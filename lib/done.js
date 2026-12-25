'use strict';
// done: stop the turn from ending on "tests pass" or "fixed" when nothing was run or changed.
const fs = require('fs');

const RUN = /^(Bash|PowerShell|BashOutput|TaskOutput|Agent|Task|Workflow|Skill|mcp__.*)$/;
const EDIT = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const PROSE = /\.(md|mdx|txt|rst|adoc)$/i;

// Sentences that do not claim a result.
const HEDGE = /\b(not|never|no (?:longer|tests?|way|need)|cannot|without|unable|if|once|when|whenever|until|unless|(?:before|after) (?:the |all |your )?(?:tests?|specs?|build|checks|ci)|should|would|could|will|may|might|must|need|needs|to be|please|want|let me|going to|you can|make sure|ensure|earlier|previously|already|how|why|assuming|(?:is|are|be) expected|expect)\b|n[’']t\b|\?/i;
const CHECKED = [
  /\b(tests?|specs?|test suite|suite|checks|build|lint|type ?check|ci)\b[^.!\n]{0,40}\b(pass(es|ed|ing)?|succeed(s|ed)?|succeeds|green|clean)\b/i,
  /\b(I|we)([’']ve| have)?( also| just)? (tested|verified|confirmed|validated|double-checked|ran|run)\b/i,
  /^(all )?(tested|verified|confirmed)\b/i,
  /\b(is|are|was|been|and|now) (fully )?(tested|verified)\b/i,
  /\b(ran|runs|completed|finished) (successfully|without errors?)\b/i,
  /\b(works|working) (correctly|as expected|now|end[- ]to[- ]end)\b/i,
];
const CHANGED = [
  /\b(I|we)([’']ve| have)?( also| just| now)? (fixed|implemented|added|updated|installed|deployed|shipped|released|removed|created|refactored|resolved|patched)\b/i,
  /^(all )?(fixed|implemented|installed|deployed|resolved|patched)\b/i,
  /\b(is|are|has been|have been) (now )?(fixed|implemented|installed|deployed|resolved|patched)\b/i,
];

function clean(t) {
  return String(t || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, 'x').replace(/^\s*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”/g, 'x').replace(/https?:\/\/\S+/g, 'x').replace(/[*_#]+/g, '');
}
function claims(text) {
  const out = { checked: null, changed: null };
  for (let s of clean(text).split(/(?<=[.!?;])\s+|\n+/)) {
    s = s.replace(/^[\s\-•✅✔☑\d.)]+/u, '').trim();
    if (!s || HEDGE.test(s)) continue;
    if (!out.checked && CHECKED.some((r) => r.test(s))) out.checked = s;
    if (!out.changed && CHANGED.some((r) => r.test(s))) out.changed = s;
  }
  return out;
}

function readRows(file) {
  const MAX = 8 << 20;
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, n = Math.min(size, MAX), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').replace(/^\uFEFF/, '').split('\n');
    if (size > MAX) lines.shift();
    const rows = [];
    for (const l of lines) if (l.trim()) {
      try {
        const row = JSON.parse(l);
        if (row && typeof row.type === 'string') rows.push(row);
      } catch (e) { /* half-written line */ }
    }
    return rows;
  } finally { fs.closeSync(fd); }
}
function isPrompt(r) {
  if (r.type !== 'user' || r.isMeta || r.isSidechain) return false;
  const c = (r.message || {}).content;
  return typeof c === 'string' || (Array.isArray(c) && c.some((x) => x && x.type === 'text') && !c.some((x) => x && x.type === 'tool_result'));
}

// What the session did: position of the last run, last code edit, and this turn's tools
function history(rows) {
  const h = { lastRun: -1, lastEdit: -1, editFile: '', turnTools: 0 };
  rows.forEach((r, i) => {
    if (isPrompt(r)) h.turnTools = 0;
    const c = r.type === 'assistant' && (r.message || {}).content;
    if (!Array.isArray(c)) return;
    for (const x of c) {
      if (!x || x.type !== 'tool_use' || typeof x.name !== 'string' || !x.name.trim()) continue;
      h.turnTools++;
      if (RUN.test(x.name)) h.lastRun = i;
      if (EDIT.test(x.name)) {
        const f = String((x.input || {}).file_path || (x.input || {}).notebook_path || '');
        if (!PROSE.test(f)) { h.lastEdit = i; h.editFile = f.replace(/^.*[\\/]/, ''); }
      }
    }
  });
  return h;
}

function judge(text, h) {
  const c = claims(text);
  const quote = (s) => '"' + (s.length > 90 ? s.slice(0, 90) + '...' : s) + '"';
  if (c.checked && h.lastRun < 0) return 'halthook done: you wrote ' + quote(c.checked) + ', but no command ran in this session. Run it now and show the result, or say that it was not run.';
  if (c.checked && h.lastEdit > h.lastRun) return 'halthook done: you wrote ' + quote(c.checked) + ', but ' + (h.editFile || 'code') + ' was changed after the last command ran. Run it again, or say that the last change was not run.';
  if (c.changed && !h.turnTools) return 'halthook done: you wrote ' + quote(c.changed) + ', but no tool ran in this turn. Do it now, or say when it was done.';
  return null;
}

function check(input) {
  if (input.stop_hook_active) return null; // one reminder per stop, so this cannot loop
  let rows = [];
  try { rows = readRows(input.transcript_path); } catch (e) { /* below */ }
  if (!rows.length) {
    const c = claims(input.last_assistant_message);
    if (c.checked || c.changed) throw Object.assign(new Error('the session record could not be read'), { plain: true });
    return null;
  }
  let text = input.last_assistant_message;
  if (!text) {
    const last = rows.filter((r) => r.type === 'assistant').pop();
    const c = last && (last.message || {}).content;
    text = Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : c;
  }
  return text ? judge(text, history(rows)) : null;
}

module.exports = { check, claims, judge, history };

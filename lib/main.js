'use strict';
// Shared start for the three hooks: JSON in on stdin, a decision out on stdout.
// What goes wrong in here is said to the user in one line (systemMessage), never passed over in silence.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config.json');
const LISTS = ['off', 'rebuildable', 'secretFiles', 'notSecret'];

// { cfg, note }: note says in one line why settings are not used
function config(file) {
  file = file || FILE;
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (e) {
    return e.code === 'ENOENT' ? { cfg: {}, note: null } : { cfg: {}, note: 'halthook: cannot read ' + file + ' (' + e.code + '), so your settings are not used.' };
  }
  let c;
  try { c = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); } catch (e) { /* below */ }
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    // The extra secret files still count: losing them would open what you closed.
    const text = bytes.toString('utf8'), secretFiles = [];
    for (const m of text.matchAll(/"secretFiles"\s*:\s*(\[(?:"(?:\\.|[^"\\])*"|[^"\]])*|"(?:\\.|[^"\\])*")/g)) {
      for (const token of m[1].match(/"(?:\\.|[^"\\])*"/g) || []) {
        try { secretFiles.push(JSON.parse(token)); } catch { /* incomplete string */ }
      }
    }
    return { cfg: { secretFiles },
      note: 'halthook: ' + file + ' is not valid JSON, so all three hooks are on. Correct the file.' + (secretFiles.length ? ' Readable secretFiles names were kept.' : '') };
  }
  const wrong = LISTS.filter((k) => c[k] !== undefined && typeof c[k] !== 'string' && !(Array.isArray(c[k]) && c[k].every((x) => typeof x === 'string')));
  const cfg = {};
  for (const k of LISTS) if (c[k] !== undefined && !wrong.includes(k)) cfg[k] = [].concat(c[k]);
  if (Array.isArray(c.secretFiles)) cfg.secretFiles = c.secretFiles.filter(v => typeof v === 'string');
  return { cfg, note: wrong.length ? 'halthook: "' + wrong.join('", "') + '" in ' + file + ' is not a list of names. Correct the file.' + (wrong.includes('secretFiles') && cfg.secretFiles?.length ? ' Readable secretFiles names were kept.' : '') : null };
}

// When a call cannot be checked, only one that names a delete or a secret file is refused.
// Refusing every call would leave Claude without any command until the fault is mended.
function fields(input, raw) {
  const a = input?.tool_input || input?.input || input;
  if (typeof a==='string') return [a];
  if (a) return [a.command,a.file_path,a.path,a.glob].flat().filter(v=>typeof v==='string');
  // Truncated JSON. Never match a command against cwd or transcript_path.
  const values = [];
  for (const m of raw.matchAll(/"(?:command|input|file_path|path|glob)"\s*:\s*"((?:\\.|[^"\\])*)/g)) {
    try { values.push(JSON.parse('"'+m[1]+'"')); } catch { values.push(m[1]); }
  }
  return values;
}
function deletion(text) {
  return /(?:^|[;&|(\n]|\b(?:sudo|command|exec|then|do)\s+)\s*(?:[^\s;|&]*[\\/])?(?:rm|rmdir|rd|ri|del|erase|unlink|shred|remove-item|mkfs|diskpart|format-volume|clear-disk|dd)(?:\.exe)?(?:\s|$)|\s-delete\b|\bgit\b[^\n|;&]*\s(?:rm|reset|clean|restore|read-tree|update-index|checkout-index|stash\s+(?:drop|clear)|push\s+[^;]*-f|checkout(?!\s+-[bB]\s)|switch\s+-f)\b/i.test(text);
}

const say = (o) => process.stdout.write(JSON.stringify(o));
const deny = (why) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });

function unchecked(name, why, values, cfg, note) {
  const start = 'halthook ' + name + ': this ' + (name === 'done' ? 'answer' : 'call') + ' was not checked, because ' + why + '.';
  let hit = false;
  try {
    hit = name==='wipe' ? values.some(deletion) : name==='secrets' &&
      values.some(v => require('./secret-names').isSecret(v,cfg) || require('./secret-names').named(v,cfg));
  } catch { /* A broken install must still report the failed check. */ }
  if (!hit) return say({ systemMessage: start + (name!=='done' ? ' It ran.' : '') });
  const msg = start + ' It names a ' + (name==='wipe' ? 'delete' : 'secret file') + ', so it was refused.' + (note ? ' '+note : '');
  say({ systemMessage: msg, ...deny(msg + ' If this is really wanted, ask the user to run it in their own terminal.') });
}
function readable(name, i) {
  if (!i || typeof i !== 'object') return false;
  if (name === 'done') return true;
  const a = i.tool_input;
  return typeof i.tool_name === 'string' && !!a && typeof a === 'object' && (!/^(Bash|PowerShell)$/.test(i.tool_name) || typeof a.command === 'string');
}

function run(name) {
  let raw = '', input;
  try {
    const bytes = fs.readFileSync(0);
    raw = bytes.toString('utf8');
    input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch (e) { /* use raw fields only for the existing fallback */ }
  const { cfg, note } = config();
  if ((cfg.off || []).includes(name)) {
    if (name==='done' && note && !input?.stop_hook_active) say({systemMessage:note});
    return;
  }
  if (!readable(name, input)) return unchecked(name, 'what Claude Code sent could not be read', fields(input,raw), cfg, note);
  let why;
  try { why = require('./' + name).check(input, cfg); } catch (e) {
    return unchecked(name, e.plain ? e.message : 'the hook failed (' + String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 120) + ')',
      fields(input,raw), cfg, note);
  }
  // Broken settings are named once per turn, and with every refusal, because the settings might have excused it.
  const extra = note && (why || (name === 'done' && !input.stop_hook_active)) ? { systemMessage: note } : null;
  if (!why && !extra) return;
  say({ ...extra, ...(!why ? {} : name === 'done' ? { decision: 'block', reason: why } : deny(why)) });
}
module.exports = { run, config };

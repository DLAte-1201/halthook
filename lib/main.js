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
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch (e) {
    return e.code === 'ENOENT' ? { cfg: {}, note: null } : { cfg: {}, note: 'halthook: cannot read ' + file + ' (' + e.code + '), so your settings are not used.' };
  }
  let c;
  try { c = JSON.parse(text); } catch (e) { /* below */ }
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    // The extra secret files still count: losing them would open what you closed.
    const m = /"secretFiles"\s*:\s*\[([^\]]*)/.exec(text);
    return { cfg: { secretFiles: m ? (m[1].match(/"[^"\n]+"/g) || []).map((x) => x.slice(1, -1)) : [] },
      note: 'halthook: ' + file + ' is not valid JSON, so your settings are not used and all three hooks are on. Correct the file.' };
  }
  const wrong = LISTS.filter((k) => c[k] !== undefined && typeof c[k] !== 'string' && !(Array.isArray(c[k]) && c[k].every((x) => typeof x === 'string')));
  const cfg = {};
  for (const k of LISTS) if (c[k] !== undefined && !wrong.includes(k)) cfg[k] = [].concat(c[k]);
  return { cfg, note: wrong.length ? 'halthook: "' + wrong.join('", "') + '" in ' + file + ' is not a list of names, so it is not used. Correct the file.' : null };
}

// When a call cannot be checked, only one that names a delete or a secret file is refused.
// Refusing every call would leave Claude without any command until the fault is mended.
const NAMED = {
  wipe: [/(?<![\w.-])(rm|rmdir|rd|ri|del|erase|unlink|shred|remove-item|mkfs|diskpart|format-volume|clear-disk|dd)(?![\w-])|\s-delete\b|\bgit\b[^\n|;&]*\s(reset|clean|checkout|restore|switch|stash|push)\b/i, 'names a delete'],
  secrets: [/(?<![\w)\]])\.env\b(?!\.(example|sample|template|dist|defaults|schema)\b)|\bid_(rsa|dsa|ecdsa|ed25519)\b(?!\.pub)|\.aws[\\/]+credentials|\.(netrc|pgpass|git-credentials)\b|\.(pem|p12|pfx|ppk|jks|keystore)\b/i, 'names a secret file'],
};

const say = (o) => process.stdout.write(JSON.stringify(o));
const deny = (why) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });

function unchecked(name, why, text) {
  const start = 'halthook ' + name + ': this ' + (name === 'done' ? 'answer' : 'call') + ' was not checked, because ' + why + '.';
  const [re, what] = NAMED[name] || [];
  if (!re || !re.test(text)) return say({ systemMessage: start + (re ? ' It ran.' : '') });
  const msg = start + ' It ' + what + ', so it was refused.';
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
  try { raw = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''); input = JSON.parse(raw); } catch (e) { /* below */ }
  const { cfg, note } = config();
  if ((cfg.off || []).includes(name)) return;
  if (!readable(name, input)) return unchecked(name, 'what Claude Code sent could not be read', raw.replace(/\\[nrt]/g, ' '));
  let why;
  try { why = require('./' + name).check(input, cfg); } catch (e) {
    const a = input.tool_input || {};
    return unchecked(name, e.plain ? e.message : 'the hook failed (' + String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 120) + ')',
      [a.command, a.file_path, a.path, a.glob].filter((x) => typeof x === 'string').join(' '));
  }
  // Broken settings are named once per turn, and with every refusal, because the settings might have excused it.
  const extra = note && (why || (name === 'done' && !input.stop_hook_active)) ? { systemMessage: note } : null;
  if (!why && !extra) return;
  say({ ...extra, ...(!why ? {} : name === 'done' ? { decision: 'block', reason: why } : deny(why)) });
}
module.exports = { run, config };

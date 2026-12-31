#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const VERSION = require('../package.json').version;
const HELP = `halthook ${VERSION}: three Claude Code hooks that block

  npx github:DLAte-1201/halthook install            add the hooks for every project (~/.claude)
  npx github:DLAte-1201/halthook install --project  add them to this folder only (.claude)
  npx github:DLAte-1201/halthook status             show every place it is installed: all projects, this folder, plugin
  npx github:DLAte-1201/halthook check "<command>"  preview default wipe and secrets rules without running the command
  npx github:DLAte-1201/halthook remove             take the hooks out (add --project if you used it)

  --powershell  preview a PowerShell command instead of Bash
  --dry-run     preview an install or removal without writing files
  check ignores config.json. Read BLOCKED or allowed. Both exit 0.
`;

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const cmd = args.find((a) => !a.startsWith('--')) || 'help';
const base = flag('--project') ? path.join(process.cwd(), '.claude') : process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const dest = path.join(base, 'halthook');
const settingsFile = path.join(base, 'settings.json');
const slash = (p) => p.replace(/\\/g, '/');

function fail(m) { console.error(m); process.exit(1); }
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function validSettings(s) {
  if (!record(s)) return false;
  if (s.hooks === undefined) return true;
  if (!record(s.hooks)) return false;
  const strings = a => Array.isArray(a) && a.every(x => typeof x === 'string');
  const hook = h => record(h) && (h.args === undefined || strings(h.args));
  const group = e => record(e) && (e.hooks === undefined || (Array.isArray(e.hooks) && e.hooks.every(hook)));
  return Object.values(s.hooks).every(events => Array.isArray(events) && events.every(group));
}
function readText(file) {
  return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
}
function load() {
  let t;
  try { t = readText(settingsFile); } catch (e) {
    if (e.code === 'ENOENT') return {};
    fail('Stopped, nothing changed: cannot read ' + settingsFile + ' (' + e.code + ').');
  }
  let s;
  try { s = t.trim() ? JSON.parse(t) : {}; } catch (e) { fail('Stopped, nothing changed: ' + settingsFile + ' is not valid JSON (' + e.message + ').'); }
  if (!validSettings(s)) fail('Stopped, nothing changed. Unexpected hooks or settings in ' + settingsFile);
  return s;
}
function save(s) {
  fs.mkdirSync(base, { recursive: true });
  if (fs.existsSync(settingsFile)) {
    const stem = settingsFile + '.bak-halthook-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    let bak = stem;
    for (let n = 2; fs.existsSync(bak); n++) bak = stem + '-' + n;
    fs.copyFileSync(settingsFile, bak);
    console.log('backup:   ' + bak);
  }
  const target = fs.existsSync(settingsFile) ? fs.realpathSync(settingsFile) : settingsFile;
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o600;
  const temp = target + '.tmp-' + process.pid;
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', mode);
    try { fs.writeFileSync(fd, JSON.stringify(s, null, 2) + '\n'); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, target);
  } catch (e) {
    if (fd !== undefined) fs.rmSync(temp, {force:true});
    fail('cannot write ' + settingsFile + ' (' + e.message + ').');
  }
}
function nodeOnPath() {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  return (process.env.PATH || process.env.Path || '').split(path.delimiter).some((d) => path.isAbsolute(d) && fs.existsSync(path.join(d, exe)));
}
const mine = (h, to) => (h.args || []).some((a) => slash(String(a)).startsWith(slash(to || dest) + '/hooks/'));
function strip(s) {
  let n = 0;
  for (const ev of Object.keys(s.hooks || {})) {
    s.hooks[ev] = s.hooks[ev].filter((e) => {
      if (!(e.hooks || []).some((h) => mine(h))) return true;
      const keep = e.hooks.filter((h) => !mine(h));
      n += e.hooks.length - keep.length;
      e.hooks = keep;
      return keep.length > 0;
    });
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  return n;
}

function registrations(to) {
  const want = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  for (const groups of Object.values(want)) {
    for (const h of groups.flatMap(group => group.hooks)) {
      h.args = h.args.map(a => a.replace('${CLAUDE_PLUGIN_ROOT}', () => slash(to)));
    }
  }
  return want;
}

function install() {
  const s = load();
  const before = JSON.stringify(s);
  strip(s);
  s.hooks = s.hooks || {};
  const want = registrations(dest);
  const node = nodeOnPath() ? 'node' : slash(process.execPath);
  for (const ev of Object.keys(want)) {
    for (const e of want[ev]) {
      for (const h of e.hooks) h.command = node;
      (s.hooks[ev] = s.hooks[ev] || []).push(e);
    }
  }
  if (flag('--dry-run')) { console.log('would copy the hooks to ' + dest + '\nwould add 3 entries to ' + settingsFile); return; }
  for (const d of ['lib', 'hooks']) fs.cpSync(path.join(ROOT, d), path.join(dest, d), { recursive: true });
  console.log('hooks:    ' + dest);
  if (JSON.stringify(s) !== before) save(s);
  console.log('settings: ' + settingsFile + '\nInstalled: wipe, secrets, done. Start a new Claude Code session.');
}
function remove() {
  const s = load();
  const n = strip(s);
  if (flag('--dry-run')) { console.log('would remove ' + n + ' entries from ' + settingsFile); return; }
  if (n) save(s);
  for (const d of ['lib', 'hooks']) fs.rmSync(path.join(dest, d), { recursive: true, force: true });
  try { fs.rmdirSync(dest); } catch {}
  console.log('removed ' + n + ' entries from ' + settingsFile);
}
function inspect(s, to) {
  const list = hooks => Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap(({ matcher, hooks = [] }) => hooks.map(hook => ({ event, matcher, hook }))));
  const entries = list(s.hooks || {}).filter(e => mine(e.hook, to));
  if (!entries.length && !['hooks', 'lib'].some(d => fs.existsSync(path.join(to, d)))) return null;
  const expected = list(registrations(to));
  const found = expected.filter(want => entries.some(({ event, matcher, hook }) =>
    event === want.event && matcher === want.matcher && hook.type === 'command' &&
    typeof hook.command === 'string' && hook.command.trim() &&
    hook.args.length === 1 && slash(hook.args[0]) === want.hook.args[0]));
  const files = expected.map(e => 'hooks/' + path.basename(e.hook.args[0]));
  for (const file of fs.readdirSync(path.join(ROOT, 'lib'))) {
    if (file.endsWith('.js')) files.push('lib/' + file);
  }
  const missing = files.filter(file => {
    try { return !fs.statSync(path.join(to, file)).isFile(); } catch { return true; }
  });
  const complete = !missing.length && found.length === expected.length && entries.length === expected.length;
  return { complete, count: found.length, total: expected.length, missing };
}

function status() {
  const read = (f) => {
    try { return JSON.parse(readText(f) || '{}'); } catch (e) {
      if (e.code !== 'ENOENT') { console.log('cannot read ' + f + (e.code ? ' (' + e.code + ')' : ': not valid JSON')); process.exitCode = 1; }
      return {};
    }
  };
  const user = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), here = path.join(process.cwd(), '.claude');
  const places = path.resolve(user) === path.resolve(here) ? [[user, 'every project']] : [[user, 'every project'], [here, 'this project only']];
  let ways = 0, disabled = false, incomplete = false, disabledAt;
  const enabled = {};
  for (const [dir, scope] of places) {
    const f = path.join(dir, 'settings.json'), to = path.join(dir, 'halthook'), s = read(f);
    if (!validSettings(s)) {
      console.error('Stopped, nothing changed. Unexpected hooks or settings in ' + f);
      process.exitCode = 1;
      continue;
    }
    if (s.disableAllHooks === true) disabledAt = f;
    Object.assign(enabled, s.enabledPlugins);
    const result = inspect(s, to);
    if (!result) continue;
    if (result.complete) ways++;
    else { incomplete = true; process.exitCode = 1; }
    const again = 'incomplete, run install' + (dir === here ? ' --project' : '') + ' again';
    console.log((result.complete ? 'installed' : again) + ': ' + result.count + ' of ' + result.total + ' entries in ' + f + ' (' + scope + ')');
    if (result.missing.length) console.log('missing: ' + result.missing.join(', '));
    const note = fs.existsSync(path.join(to, 'config.json')) && require('../lib/main').config(path.join(to, 'config.json')).note;
    if (note) console.log(note);
  }
  const local = path.join(here, 'settings.local.json'), overrides = read(local);
  if (overrides?.disableAllHooks === true) disabledAt = local;
  Object.assign(enabled, overrides?.enabledPlugins);
  const all = read(path.join(user, 'plugins', 'installed_plugins.json'))?.plugins || {};
  for (const id of Object.keys(all).filter((k) => /^halthook@/.test(k))) {
    const mineHere = [].concat(all[id]).filter((p) => p && (!p.projectPath || path.relative(p.projectPath, process.cwd()) === ''));
    if (!mineHere.length) continue;
    const on = enabled[id] !== false;
    if (on) ways++; else disabled = true;
    console.log((on ? 'installed' : 'switched off') + ': plugin ' + id + ' ' + mineHere.map((p) => p.version + ' (' + (p.scope === 'user' ? 'every project' : 'this project only') + ')').join(', '));
  }
  if (!ways && !disabled && !incomplete) console.log('not installed: nothing in ' + user + ' or ' + here);
  if (ways && disabledAt) {
    console.log('switched off: disableAllHooks in ' + disabledAt);
    process.exitCode = 1;
  } else if (ways > 1) console.log('It is installed ' + ways + ' ways, so each hook runs ' + ways + ' times. Keep one.');
}
function check() {
  const command = args.slice(args.indexOf('check') + 1).find(arg => arg !== '--powershell');
  if (!command) fail('Usage: npx github:DLAte-1201/halthook check "<command>"');
  const input = { tool_name: flag('--powershell') ? 'PowerShell' : 'Bash', tool_input: { command }, cwd: process.cwd() };
  const why = require('../lib/wipe').check(input, {}) || require('../lib/secrets').check(input, {});
  console.log(why ? 'BLOCKED  ' + why : 'allowed');
}

if (flag('--version')) console.log(VERSION);
else if (cmd === 'install') install();
else if (cmd === 'remove' || cmd === 'uninstall') remove();
else if (cmd === 'status') status();
else if (cmd === 'check') check();
else { console.log(HELP); if (cmd !== 'help') process.exitCode = 1; }

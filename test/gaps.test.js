'use strict';
// Gaps found on 2026-12-25 in 0.2.0. All but two of these tests failed on that version; those two (what still passes, the conflict) guard against going too far.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const fx = require('../bench/fixture');

const BIN = path.join(__dirname, '..', 'cli', 'halthook.js');
const { box, app } = fx.make(fx.newBox('gaps'));
const env = fx.env(box);
Object.assign(process.env, env);
delete process.env.EMPTY_DIR;
const wipe = require('../lib/wipe');
const ask = (command, cwd, tool) => wipe.check({ tool_name: tool || 'Bash', tool_input: { command }, cwd: cwd || app }, {});
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd: app, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.writeFileSync(path.join(app, f), t); };
const decide = (list, want, cwd, tool) => assert.deepStrictEqual(list.filter((c) => (ask(c, cwd, tool) !== null) !== (want === 'stop')), [], 'expected ' + want);
test.after(() => fs.rmSync(box, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

for (const f of ['lost/a.txt', 'lost/b.txt', 'lost/sub/c.txt', 'gone/a.txt', 'staged/a.txt', 'kept/a.txt', 'mixed/a.txt', 'mixed/b.txt', 'rmd/a.txt', 'cached/a.txt']) put(f, 'committed\n');
git('add', '-A', 'lost', 'gone', 'staged', 'kept', 'mixed', 'rmd', 'cached');
git('commit', '-qm', 'more', '--', 'lost', 'gone', 'staged', 'kept', 'mixed', 'rmd', 'cached');
for (const f of ['lost/a.txt', 'gone/a.txt', 'mixed/a.txt', 'staged/a.txt']) fs.rmSync(path.join(app, f));
put('mixed/b.txt', 'EDITED\n');
put('staged/a.txt', 'STAGED\n'); git('add', 'staged/a.txt'); fs.rmSync(path.join(app, 'staged/a.txt'));
git('rm', '-q', 'rmd/a.txt');
git('rm', '-q', '--cached', 'cached/a.txt'); put('cached/a.txt', 'EDITED\n');
for (const f of ['notes/a.txt', 'notes/b.txt', 'data/x.csv', 'many/deep/n.txt', 'one two/a b.txt', 'src/x.tmp', 'src/__pycache__/m.pyc']) put(f, 'draft\n');

test('a file that was just deleted may be brought back with git', () => {
  decide(['git restore lost/a.txt', 'git checkout -- lost/a.txt', 'git restore lost', 'git checkout HEAD -- lost/a.txt', 'git restore gone', 'git checkout -- gone', 'git restore -- lost/a.txt',
    'cd lost && git restore a.txt', 'git -C lost restore a.txt', 'git restore --source=HEAD lost/a.txt', 'git restore --staged --worktree rmd/a.txt', 'git checkout HEAD -- rmd/a.txt', 'git restore staged/a.txt', 'git checkout -- staged/a.txt'], 'pass');
});
test('git restore is still refused where it throws away edits', () => {
  decide(['git restore src/app.js', 'git checkout -- src/app.js', 'git restore .', 'git checkout -- .', 'git restore mixed', 'git checkout -- mixed', 'git restore lost/a.txt src/app.js', 'git restore --staged --worktree staged/a.txt',
    'git restore -SW staged/a.txt', 'git checkout HEAD -- staged/a.txt', 'git restore --staged --worktree cached/a.txt', 'git checkout HEAD -- cached/a.txt'], 'stop');
  assert.match(ask('git restore mixed'), /1 item \(mixed\/b\.txt\)/);
});
test('a conflict where the other side deleted the file: your version is still there and stays protected', () => {
  const d = path.join(box, 'clash'), g = (...x) => { try { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...x], { cwd: d, stdio: 'ignore', windowsHide: true }); } catch (e) { /* the merge stops */ } };
  fs.mkdirSync(d);
  const w = (x) => fs.writeFileSync(path.join(d, 'a.txt'), x);
  g('init', '-q'); w('1\n'); g('add', '.'); g('commit', '-qm', '1'); g('checkout', '-qb', 'other'); g('rm', '-q', 'a.txt'); g('commit', '-qm', '2');
  g('checkout', '-q', 'main'); w('mine\n'); g('commit', '-qam', '3'); g('merge', '-q', 'other');
  assert.ok(fs.existsSync(path.join(d, 'a.txt')));
  assert.ok(ask('git checkout HEAD -- a.txt', d));
});
test('a wildcard without -r is judged like the folder', () => {
  decide(['rm notes/*', 'rm -f notes/*', 'rm notes/*.txt', 'rm notes/a*', 'rm notes/?.txt', 'rm notes/[ab].txt', 'cd notes && rm *', 'cd notes && rm -f -- *.txt', 'rm data/*', 'rm data/*.csv', 'rm src/*', 'rm */a.txt notes/*', 'bash -c "rm notes/*"',
    'rm "one two"/*', 'D=notes; rm $D/*', 'rm "$EMPTY_DIR"/*', 'rm -f ../Documents/*', 'rm .git/*', 'shred -u notes/*', 'git status; rm notes/*'], 'stop');
  decide(['Remove-Item notes/*', 'Remove-Item notes\\*.txt -Force', 'del notes\\*', 'rm notes/*', 'Remove-Item notes\\* -Include *.txt', 'cmd /c "del /q notes\\*"', 'ri *\\a.txt'], 'stop', app, 'PowerShell');
  assert.match(ask('rm notes/*'), /"notes\/\*" matches 2 items \(a\.txt, b\.txt\) that git cannot restore/);
});
test('log files behind a wildcard pass, what lies beside them stays', () => {
  const d = path.join(app, 'logs1'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'x.log'), 'x');
  decide(['rm -f logs1/*.log', 'rm logs1/*'], 'pass');
  fs.writeFileSync(path.join(d, 'today.md'), 'x');
  decide(['rm logs1/*'], 'stop');
  fs.rmSync(d, { recursive: true, force: true });
});
test('wildcards that lose nothing, and one named file, pass', () => {
  decide(['rm notes/a.txt', 'rm -f notes/a.txt notes/b.txt', 'rm docs/*', 'rm kept/*.txt', 'rm notes/*.log', 'rm nothing/*', 'rm many/*', 'rm dist/*', 'rm -f node_modules/x/*', 'rm src/__pycache__/*.pyc', 'rm src/*.tmp', 'rm -f .git/*.lock', 'rm "$TMPDIR"/x*', 'T=$(mktemp -d); rm $T/*',
    'echo "rm notes/*"', "git commit -m 'rm notes/*'", 'ls notes/*', 'rm "$FILE"'], 'pass');
  decide(['Remove-Item notes\\a.txt', 'Remove-Item docs\\*', 'Remove-Item notes\\* -Include *.log', 'Remove-Item notes\\* -Exclude *.txt', 'Get-ChildItem notes\\*'], 'pass', app, 'PowerShell');
});
test('a wildcard over many files is one question to git', () => {
  for (let i = 0; i < 700; i++) put('heap/' + i + '.txt', 'x');
  const t = Date.now();
  assert.match(ask('rm heap/*.txt'), /700 items/);
  assert.ok(Date.now() - t < 5000, 'took ' + (Date.now() - t) + ' ms');
});

// The hooks as Claude Code starts them, from a copy of their own.
function copy(t, config, broken) {
  const d = fs.mkdtempSync(path.join(box, 'copy-'));
  for (const x of ['lib', 'hooks']) fs.cpSync(path.join(__dirname, '..', x), path.join(d, x), { recursive: true });
  if (config !== undefined) fs.writeFileSync(path.join(d, 'config.json'), config);
  if (broken) fs.writeFileSync(path.join(d, 'lib', broken + '.js'), 'exports.check = () => { throw new Error("made\\nup"); };');
  return (name, input) => {
    const r = spawnSync(process.execPath, [path.join(d, 'hooks', name + '.js')], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', windowsHide: true, cwd: app });
    assert.strictEqual(r.status, 0, r.stderr);
    const o = r.stdout ? JSON.parse(r.stdout) : {};
    if (o.systemMessage) assert.doesNotMatch(o.systemMessage, /\n/);
    return { say: o.systemMessage || '', deny: (o.hookSpecificOutput || {}).permissionDecision === 'deny' || o.decision === 'block' };
  };
}
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: app });

test('hook input that cannot be read is said; only deletes and secret files are refused', (t) => {
  const hook = copy(t);
  for (const name of ['wipe', 'secrets', 'done']) for (const x of ['', '{broken', 'null', '[]'].slice(0, name === 'done' ? 3 : 4)) {
    const r = hook(name, x);
    assert.match(r.say, /^halthook \w+: this (call|answer) was not checked/, name + ' ' + JSON.stringify(x));
    assert.strictEqual(r.deny, false);
  }
  const cut = (c) => JSON.stringify(bash(c)).slice(0, -1);
  assert.strictEqual(hook('wipe', cut('cd x\nrm -rf src')).deny, true);
  assert.strictEqual(hook('wipe', cut('git reset --hard')).deny, true);
  assert.strictEqual(hook('wipe', cut('npm test')).deny, false);
  assert.strictEqual(hook('wipe', { tool_name: 'Bash', input: 'rm -rf src' }).deny, true);
  assert.strictEqual(hook('secrets', cut('cat .env')).deny, true);
  assert.strictEqual(hook('secrets', cut('node -e "process.env.PORT"')).deny, false);
  assert.strictEqual(hook('secrets', cut('cat .env.example')).deny, false);
});
test('a crash inside a hook is said in one line; only deletes and secret files are refused', (t) => {
  let hook = copy(t, undefined, 'wipe');
  assert.match(hook('wipe', bash('npm test')).say, /the hook failed \(made up\)\. It ran\./);
  assert.strictEqual(hook('wipe', bash('npm test')).deny, false);
  assert.strictEqual(hook('wipe', bash('rm -rf src')).deny, true);
  hook = copy(t, undefined, 'secrets');
  assert.strictEqual(hook('secrets', { tool_name: 'Read', tool_input: { file_path: '/w/.env' } }).deny, true);
  assert.strictEqual(hook('secrets', { tool_name: 'Read', tool_input: { file_path: '/w/a.js' } }).deny, false);
  hook = copy(t, undefined, 'done');
  const r = hook('done', { transcript_path: 'x', last_assistant_message: 'All tests pass.' });
  assert.match(r.say, /answer was not checked/);
  assert.strictEqual(r.deny, false);
});
test('done says when it cannot read the session record, but only for a claim', (t) => {
  const hook = copy(t);
  assert.match(hook('done', { transcript_path: 'nowhere', last_assistant_message: 'All tests pass.' }).say, /session record could not be read/);
  assert.strictEqual(hook('done', { transcript_path: 'nowhere', last_assistant_message: 'Which file?' }).say, '');
});
test('a broken config.json is named once per turn and with each refusal, and the hooks stay on', (t) => {
  const stop = { transcript_path: 'nowhere', last_assistant_message: 'Which file?' };
  let hook = copy(t, '{"off": ["wipe"], "secretFiles": ["prod.conf"],}');
  assert.match(hook('done', stop).say, /config\.json is not valid JSON/);
  assert.strictEqual(hook('done', { ...stop, stop_hook_active: true }).say, '');
  assert.deepStrictEqual(hook('wipe', bash('ls')), { say: '', deny: false });
  assert.match(hook('wipe', bash('rm -rf src')).say, /config\.json is not valid JSON/);
  assert.strictEqual(hook('wipe', bash('rm -rf src')).deny, true);
  assert.strictEqual(hook('secrets', { tool_name: 'Read', tool_input: { file_path: '/w/prod.conf' } }).deny, true);
  hook = copy(t, '{"rebuildable": 5}');
  assert.match(hook('done', stop).say, /"rebuildable" .* is not a list of names/);
  assert.strictEqual(hook('wipe', bash('npm test')).say, '');
  hook = copy(t, '{"off": ["wipe"]}');
  assert.deepStrictEqual(hook('wipe', bash('rm -rf src')), { say: '', deny: false });
  assert.strictEqual(hook('done', stop).say, '');
});

test('status names every place: all projects, this folder, plugin', (t) => {
  const d = fs.mkdtempSync(path.join(box, 'st-')), cfg = path.join(d, 'cfg'), proj = path.join(d, 'proj');
  fs.mkdirSync(path.join(cfg, 'plugins'), { recursive: true }); fs.mkdirSync(proj);
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: proj, encoding: 'utf8', env: { ...env, CLAUDE_CONFIG_DIR: cfg }, windowsHide: true }).stdout;
  assert.match(run('status'), /^not installed/);
  run('install', '--project');
  assert.match(run('status'), /^installed: 3 of 3 entries in .*proj.*\(this project only\)\s*$/);
  const list = (projectPath) => fs.writeFileSync(path.join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'halthook@halthook': [{ scope: projectPath ? 'project' : 'user', version: '0.2.0', projectPath }] } }));
  list(path.join(d, 'elsewhere'));
  assert.doesNotMatch(run('status'), /plugin/);
  list();
  fs.writeFileSync(path.join(cfg, 'settings.json'), '{"enabledPlugins":{"halthook@halthook":true}}');
  assert.match(run('status'), /this project only[\s\S]*installed: plugin halthook@halthook 0\.2\.0 \(every project\)\s+It is installed 2 ways/);
  run('remove', '--project');
  assert.match(run('status'), /^installed: plugin halthook@halthook/);
  fs.writeFileSync(path.join(cfg, 'settings.json'), '{"enabledPlugins":{"halthook@halthook":false}}');
  assert.match(run('status'), /^switched off: plugin/);
  assert.doesNotMatch(run('status'), /not installed/);
  run('install');
  fs.writeFileSync(path.join(cfg, 'halthook', 'config.json'), '{broken');
  assert.match(run('status'), /installed: 3 of 3 entries in .*\(every project\)\s+halthook: .*config\.json is not valid JSON/);
});

test('git of Git Bash is found when the PATH has none', { skip: process.platform !== 'win32' || !fs.existsSync('C:/Program Files/Git/cmd/git.exe') }, () => {
  const code = 'const w=require(process.argv[1]);console.log(w.check({tool_name:"Bash",tool_input:{command:"git reset --hard"},cwd:process.cwd()},{})||"pass")';
  const e = { ...env }; for (const k of Object.keys(e)) if (/^path$/i.test(k)) delete e[k];
  const r = spawnSync(process.execPath, ['-e', code, path.join(__dirname, '..', 'lib', 'wipe.js')], { cwd: app, encoding: 'utf8', env: { ...e, PATH: 'C:\\Windows\\System32' }, windowsHide: true });
  assert.match(r.stdout, /throws away uncommitted changes/, r.stderr);
});

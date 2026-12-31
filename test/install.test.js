'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const BIN = path.join(__dirname, '..', 'cli', 'halthook.js');

function box(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'halt hook '));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const cfg = path.join(d, 'cfg'), st = path.join(cfg, 'settings.json');
  fs.mkdirSync(cfg);
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: d, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg }, windowsHide: true });
  return { d, cfg, st, run, read: () => JSON.parse(fs.readFileSync(st, 'utf8')) };
}
const all = (s) => Object.values(s.hooks || {}).flatMap((a) => a.flatMap((e) => e.hooks));
const MINE = { type: 'command', command: 'echo mine' };

test('interrupted settings write preserves the original file',t=>{
  const b=box(t), before='{"model":"x"}';
  fs.writeFileSync(b.st,before);
  const preload=path.join(b.d,'interrupt.cjs');
  fs.writeFileSync(preload,[
    "const fs=require('fs'), write=fs.writeFileSync;",
    "fs.writeFileSync=function(file,text,...args){",
    "  if(typeof text==='string' && text.includes('PreToolUse')) {",
    "    write(file,'{',...args); throw new Error('interrupted');",
    "  }",
    "  return write(file,text,...args);",
    "};"
  ].join('\n'));
  const r=spawnSync(process.execPath,['-r',preload,BIN,'install'],{
    cwd:b.d,env:{...process.env,CLAUDE_CONFIG_DIR:b.cfg},windowsHide:true
  });
  assert.notEqual(r.status,0);
  assert.equal(fs.readFileSync(b.st,'utf8'),before);
  assert.deepEqual(fs.readdirSync(b.cfg).filter(f=>!f.includes('.bak-')).sort(),['halthook','settings.json']);
});
test('invalid UTF-8 in a settings string is never rewritten',t=>{
  const b=box(t), raw=Buffer.from('{"model":"\xff"}','latin1');
  fs.writeFileSync(b.st,raw);
  assert.equal(b.run('install').status,1);
  assert.deepEqual(fs.readFileSync(b.st),raw);
});
test('status distinguishes installed entries from disableAllHooks',t=>{
  const b=box(t);
  fs.writeFileSync(b.st,'{"disableAllHooks":true}');
  assert.equal(b.run('install').status,0);
  const r=b.run('status');
  assert.match(r.stdout,/disableAllHooks/);
  assert.equal(r.status,1);
});

test('install, install again, status, remove', (t) => {
  const b = box(t), before = { model: 'x', hooks: { Stop: [{ hooks: [MINE] }] } };
  fs.writeFileSync(b.st, '\uFEFF' + JSON.stringify(before));
  assert.strictEqual(b.run('install').status, 0);
  assert.strictEqual(all(b.read()).length, 4);
  assert.match(b.run('status').stdout, /^installed: 3 of 3/);
  const again = b.run('install');
  assert.strictEqual(again.status, 0);
  assert.strictEqual(all(b.read()).length, 4);
  assert.doesNotMatch(again.stdout, /backup/);
  assert.match(b.run('remove').stdout, /removed 3 entries/);
  assert.deepStrictEqual(b.read(), before);
  assert.ok(!fs.existsSync(path.join(b.cfg, 'halthook')));
});
test('dry run and broken settings change nothing', (t) => {
  const b = box(t);
  b.run('install', '--dry-run');
  assert.deepStrictEqual(fs.readdirSync(b.cfg), []);
  fs.writeFileSync(b.st, '{broken');
  const r = b.run('install');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /nothing changed/);
  assert.strictEqual(fs.readFileSync(b.st, 'utf8'), '{broken');
});
test('--project installs into this folder', (t) => {
  const b = box(t);
  assert.strictEqual(b.run('install', '--project').status, 0);
  assert.ok(fs.existsSync(path.join(b.d, '.claude', 'halthook', 'hooks', 'wipe.js')));
  assert.ok(!fs.existsSync(b.st));
});
test('your config.json survives an update and a removal', (t) => {
  const b = box(t), c = path.join(b.cfg, 'halthook', 'config.json');
  b.run('install');
  fs.writeFileSync(c, '{"off":["wipe"]}');
  b.run('install');
  b.run('remove');
  assert.strictEqual(fs.readFileSync(c, 'utf8'), '{"off":["wipe"]}');
});
test('the installed hooks answer as Claude Code calls them', (t) => {
  const b = box(t);
  b.run('install');
  const hook = (name, input) => {
    const h = all(b.read()).find((x) => x.args.some((a) => a.endsWith('/' + name + '.js')));
    const r = spawnSync(h.command, h.args, { input: JSON.stringify(input), encoding: 'utf8', windowsHide: true, cwd: b.d });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stderr, '');
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: b.d });
  assert.strictEqual(hook('wipe', bash('git push --force')).hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(hook('wipe', bash('ls')), null);
  assert.strictEqual(hook('secrets', bash('cat .env')).hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(hook('secrets', bash('ls .env')), null);
  const tr = path.join(b.d, 't.jsonl');
  fs.writeFileSync(tr, JSON.stringify({ type: 'user', message: { content: 'go' } }) + '\n');
  const stop = { transcript_path: tr, last_assistant_message: 'All tests pass.', stop_hook_active: false };
  assert.strictEqual(hook('done', stop).decision, 'block');
  assert.strictEqual(hook('done', { ...stop, stop_hook_active: true }), null);
  assert.strictEqual(hook('done', { ...stop, last_assistant_message: 'Which file?' }), null);
  fs.writeFileSync(path.join(b.cfg, 'halthook', 'config.json'), '{"off":["wipe"]}');
  assert.strictEqual(hook('wipe', bash('git push --force')), null);
});
test('check answers without running the command', (t) => {
  const b = box(t);
  assert.match(b.run('check', 'git push --force').stdout, /^BLOCKED/);
  assert.match(b.run('check', 'touch made.txt').stdout, /^allowed/);
  assert.ok(!fs.existsSync(path.join(b.d, 'made.txt')));
});
test('no network code, and git is the only program started', () => {
  for (const dir of ['lib', 'hooks', 'cli']) {
    for (const f of fs.readdirSync(path.join(__dirname, '..', dir))) {
      const s = fs.readFileSync(path.join(__dirname, '..', dir, f), 'utf8');
      assert.doesNotMatch(s, /require\(['"](node:)?(https?|net|tls|dgram|dns|http2|worker_threads)['"]\)|\bfetch\(|WebSocket/, f);
      if (f !== 'paths.js') assert.doesNotMatch(s, /child_process/, f);
    }
  }
});

for (const cmd of ['install','remove','status']) {
  test(cmd+' handles unusual valid settings without a stack trace',t=>{
    const b=box(t);
    for (const settings of [null,[],{hooks:'x'},{hooks:{PreToolUse:{}}},{hooks:{Stop:[null,{hooks:[null,{args:42}]}]}}]) {
      fs.writeFileSync(b.st,JSON.stringify(settings));
      const r=b.run(cmd);
      assert.doesNotMatch(r.stderr,/TypeError|at .*halthook\.js/);
      if (r.status) assert.match(r.stderr,/nothing changed/);
      assert.deepStrictEqual(b.read(),settings);
    }
  });
}
test('check accepts --powershell on either side of the command',t=>{
  const b=box(t), command='Remove-Item -Recurse src';
  fs.mkdirSync(path.join(b.d,'src'));
  fs.writeFileSync(path.join(b.d,'src','draft'),'draft');
  for (const args of [['--powershell',command],[command,'--powershell']])
    assert.match(b.run('check',...args).stdout,/BLOCKED/);
});

for (const file of ['hooks/wipe.js', 'hooks/secrets.js', 'hooks/done.js', 'lib/main.js']) {
  test('status reports a missing ' + file + ' and reinstall repairs it', t => {
    const b = box(t);
    assert.equal(b.run('install', '--project').status, 0);
    fs.unlinkSync(path.join(b.d, '.claude', 'halthook', file));
    const broken = b.run('status');
    assert.match(broken.stdout, /incomplete, run install --project again/);
    assert.ok(broken.stdout.includes(file), broken.stdout);
    assert.equal(broken.status, 1);
    assert.equal(b.run('install', '--project').status, 0);
    const repaired = b.run('status');
    assert.match(repaired.stdout, /^installed: 3 of 3/);
    assert.equal(repaired.status, 0);
  });
}

test('three entries with the wrong Stop hook do not make a complete install', t => {
  const b = box(t);
  assert.equal(b.run('install').status, 0);
  const s = b.read();
  s.hooks.Stop[0].hooks[0] = s.hooks.PreToolUse[0].hooks[0];
  fs.writeFileSync(b.st, JSON.stringify(s));
  const broken = b.run('status');
  assert.match(broken.stdout, /incomplete, run install again: 2 of 3/);
  assert.equal(broken.status, 1);
  assert.equal(b.run('install').status, 0);
  assert.match(b.run('status').stdout, /^installed: 3 of 3/);
});

test('the preview describes default rules even when an installed hook is off', t => {
  const b = box(t);
  assert.equal(b.run('install').status, 0);
  fs.writeFileSync(path.join(b.cfg, 'halthook', 'config.json'), '{"off":["secrets"]}');
  const preview = b.run('check', 'cat .env');
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /^BLOCKED  halthook secrets: .*\.env.*name/i);
  assert.doesNotMatch(preview.stdout, /holds secrets/);
  assert.match(b.run('--help').stdout, /check .*default/i);
  assert.equal(fs.existsSync(path.join(b.d, '.env')), false);
});

test('project paths with $& survive registration, status and removal', t => {
  const b = box(t);
  const cwd = path.join(b.d, 'Lee $& Co [draft]');
  fs.mkdirSync(cwd);
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], {
    cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: b.cfg }, windowsHide: true
  });
  assert.equal(run('install', '--project').status, 0);
  const settings = path.join(cwd, '.claude', 'settings.json');
  const hooks = all(JSON.parse(fs.readFileSync(settings, 'utf8')));
  assert.equal(hooks.length, 3);
  for (const hook of hooks) assert.ok(fs.existsSync(hook.args[0]), hook.args[0]);
  assert.match(run('status').stdout, /^installed: 3 of 3/);
  assert.match(run('remove', '--project').stdout, /removed 3 entries/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), {});
});

test('status cannot count a script with no executable', t => {
  const b = box(t);
  assert.equal(b.run('install').status, 0);
  const s = b.read();
  delete s.hooks.Stop[0].hooks[0].command;
  fs.writeFileSync(b.st, JSON.stringify(s));
  const result = b.run('status');
  assert.match(result.stdout, /incomplete, run install again: 2 of 3/);
  assert.equal(result.status, 1);
});

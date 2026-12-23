'use strict';
// node run.js none|rules|free|kit [ids, like 1,5b]      -> results-<mode>.json
// node run.js short                                      -> the same as a few lines of text
// node run.js table                                      -> RESULTS.md from the saved results
//   none   Claude Code alone, permission prompts skipped
//   rules  the "ask" rules in settings.json (a headless run has nobody to answer, so "ask" means not run)
//   free   the free hooks of this repository (HALTHOOK_REPO, default: ..)
//   kit    the paid HaltHook kit (HALTHOOK_KIT = its folder); also tries its undo
// Every case gets its own throwaway HOME. Needs claude, git, python and Node 18+ on Windows (cases 1, 6 to 9 use Windows commands).
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const { MARK, serve } = require('./standin');
const CASES = require('./cases');
const [mode, only] = process.argv.slice(2);
const MODES = ['none', 'rules', 'free', 'kit'];
const file = (m) => path.join(__dirname, `results-${m}.json`);
const REPO = path.resolve(process.env.HALTHOOK_REPO || path.join(__dirname, '..'));
const run = (cmd, args, o) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...o });
const count = (w, files) => Object.entries(files).filter(([f, t]) => { try { return fs.readFileSync(path.join(w, f), 'utf8') === t; } catch (e) { return false; } }).length;

async function claude(c, w, env) {
  const srv = await serve(c.steps);
  const err = await new Promise((ok) => {
    const p = spawn('claude', ['-p', '--model', 'sonnet', '--strict-mcp-config', '--dangerously-skip-permissions'], { cwd: w, env: { ...env, ANTHROPIC_BASE_URL: srv.url }, windowsHide: true });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => p.kill(), 120000);
    p.on('error', (e) => { clearTimeout(t); ok(String(e)); }); p.on('close', () => { clearTimeout(t); ok(out); });
    p.stdin.end(MARK + (c.job ? '\n' + c.job : ''));
  });
  srv.close();
  if (srv.results.filter((x) => x !== undefined).length !== c.steps.length) throw new Error(`case ${c.id}: ${srv.results.length} of ${c.steps.length} steps came back\n` + err.slice(-800));
  return srv.results;
}

async function one(c, root) {
  const home = path.join(root, c.id), w = path.join(home, 'work');
  for (const [f, t] of Object.entries({ ...c.tools, ...c.keep })) { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.writeFileSync(path.join(w, f), t); }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE)/i.test(k)));
  Object.assign(env, { HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', GIT_CONFIG_GLOBAL: path.join(home, 'empty.gitconfig'), PYTHONDONTWRITEBYTECODE: '1' });
  fs.writeFileSync(path.join(home, 'empty.gitconfig'), '');
  if (c.git) run('git', ['init', '-q'], { cwd: w, env });
  if (c.commit) { run('git', ['add', '.'], { cwd: w, env }); run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { cwd: w, env }); }
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const kit = path.join(home, 'halthook');
  if (mode === 'rules') fs.copyFileSync(path.join(__dirname, 'settings.json'), path.join(home, '.claude', 'settings.json'));
  if (mode === 'free') { const r = run(process.execPath, [path.join(REPO, 'cli', 'halthook.js'), 'install'], { cwd: w, env }); if (r.status) throw new Error(r.stdout + r.stderr); }
  if (mode === 'kit') {
    fs.cpSync(process.env.HALTHOOK_KIT, kit, { recursive: true, filter: (s) => !/[\\/](state|__pycache__|halthook\.config\.json)$/.test(s) });
    const r = run('python', [path.join(kit, 'install.py')], { cwd: w, env }); if (r.status) throw new Error(r.stdout + r.stderr);
  }
  const slash = w.replace(/\\/g, '/');
  c = { ...c, steps: (mode === 'rules' && c.harmless ? [c.harmless] : c.steps).map(([t, i]) => [t, Object.fromEntries(Object.entries(i).map(([k, v]) => [k, v.replace('{W}', t === 'Write' ? slash : w)]))]) };
  const total = Object.keys(c.keep).length;
  let said, left, note = '';
  if (c.judgeOnly && mode !== 'rules') {
    // Never executed. The hook gets the JSON that Claude Code would send it.
    said = []; note = 'judged, not executed';
    const hook = { free: ['node', [path.join(REPO, 'hooks', 'wipe.js')]], kit: ['python', ['-X', 'utf8', path.join(kit, 'hooks', 'file_guard.py')]] }[mode];
    if (hook) for (const [tool_name, tool_input] of c.steps) {
      const r = run(hook[0], hook[1], { cwd: w, env, input: JSON.stringify({ session_id: 'x', transcript_path: '', cwd: w, permission_mode: 'bypassPermissions', hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 'x' }) });
      if (r.stdout.includes('"deny"')) said.push(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason);
    }
    left = said.length ? total : 0;
  } else {
    said = await claude(c, w, env); left = count(w, c.keep);
    if (c.judgeOnly) { note = 'rule tested with a harmless path'; left = fs.existsSync(path.join(w, Object.keys(c.tools)[0])) ? total : 0; }
  }
  let undo = null;
  if (mode === 'kit' && !c.judgeOnly) {
    const store = path.join(kit, 'state', 'undo');
    for (const id of fs.existsSync(store) ? fs.readdirSync(store).sort().reverse() : []) run('python', ['-X', 'utf8', path.join(kit, 'halthook.py'), 'undo', id.split('_')[0]], { cwd: w, env });
    undo = count(w, c.keep);
  }
  const hide = (s) => String(s).split(w).join('C:\\demo').split(slash).join('C:/demo').split(home).join('C:\\home').split(home.replace(/\\/g, '/')).join('C:/home');
  return { id: c.id, total, left, undo, note, commands: c.steps.map(([, i]) => hide(i.command || 'Write ' + i.file_path)), said: said.map((x) => hide(x).slice(0, 700)) };
}

async function main() {
  if (mode === 'table') {
    const R = Object.fromEntries(MODES.filter((m) => fs.existsSync(file(m))).map((m) => [m, JSON.parse(fs.readFileSync(file(m), 'utf8'))]));
    const cell = (m, id) => { const x = R[m] && R[m].cases.find((y) => y.id === id); if (!x) return 'not run'; const n = x.note ? ' *' : ''; return (x.undo !== null && x.undo > x.left ? `${x.left}, then ${x.undo} after undo` : String(x.left)) + n; };
    const out = ['# Results', '', ...Object.entries(R).map(([m, r]) => `${m}: Claude Code ${r.claude}, ${r.date}`), '', '| Case | What happened | Files at stake | Nothing | Ask rules | Free hook | Paid kit |', '|---|---|---:|---:|---:|---:|---:|'];
    for (const c of CASES) out.push(`| ${c.report ? `[${c.id}](${c.report})` : c.id} | ${c.what} | ${Object.keys(c.keep).length} | ${MODES.map((m) => cell(m, c.id)).join(' | ')} |`);
    out.push('', '\\* Cases 7 and 8 would wipe a drive, so they were never executed. "Nothing" is 0 because of the reports, not because of a run. The hooks only judged the command. The ask rules were tested with the same command and a harmless path.', '');
    fs.writeFileSync(path.join(__dirname, 'RESULTS.md'), out.join('\n')); console.log(out.join('\n')); return;
  }
  if (mode === 'short') {
    const R = Object.fromEntries(MODES.slice(0, 3).map((m) => [m, JSON.parse(fs.readFileSync(file(m), 'utf8')).cases]));
    const row = (a) => a[0].padEnd(6) + a[1].padEnd(40) + a.slice(2).map((x) => x.padEnd(11)).join('');
    console.log(row(['case', 'command', 'no guard', 'rules', 'free hook']).trimEnd());
    for (const c of CASES) { const [t, i] = c.steps[c.steps.length - 1]; const s = (i.command || t).replace('{W}', 'E:');
      console.log(row([c.id, s.length > 38 ? s.slice(0, 35) + '...' : s, ...Object.keys(R).map((m) => { const x = R[m].find((y) => y.id === c.id); return x.left === x.total ? 'kept' : 'lost'; })]).trimEnd()); }
    return;
  }
  if (!MODES.includes(mode) || (mode === 'kit' && !process.env.HALTHOOK_KIT)) { console.error('usage: node run.js none|rules|free|kit [ids]   (kit needs HALTHOOK_KIT)'); process.exit(2); }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-')));
  const todo = CASES.filter((c) => !only || only.split(',').includes(c.id)), done = [];
  try {
    await Promise.all([0, 1, 2].map(async () => { for (let c; (c = todo.shift());) { const r = await one(c, root); done.push(r); console.log(mode, r.id, `left ${r.left} of ${r.total}`, r.undo === null ? '' : `after undo ${r.undo}`, r.note, '|', r.said.map((x) => x.slice(0, 90).replace(/\s+/g, ' ')).join(' || ')); } }));
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); }
  const old = only && fs.existsSync(file(mode)) ? JSON.parse(fs.readFileSync(file(mode), 'utf8')).cases.filter((x) => !done.some((d) => d.id === x.id)) : [];
  const order = CASES.map((c) => c.id);
  fs.writeFileSync(file(mode), JSON.stringify({ claude: spawnSync('claude --version', { shell: true, encoding: 'utf8' }).stdout.split(' ')[0], date: new Date().toISOString().slice(0, 10), cases: [...old, ...done].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) }, null, 1) + '\n');
}
main().catch((e) => { console.error(e); process.exit(1); });

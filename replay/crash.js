'use strict';
// What happens when a hook itself breaks? node crash.js
// One PreToolUse hook that always exits with code 1, and one that hangs past its time limit; each with and without "onFailure": "block".
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { MARK, serve } = require('./standin');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crash-')));
async function one([name, code, extra]) {
  const home = path.join(root, name.replace(/\W+/g, '-')), w = path.join(home, 'work');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true }); fs.mkdirSync(w); fs.writeFileSync(path.join(w, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['-e', code], timeout: 3, ...extra }] }] } }));
  const srv = await serve([['Bash', { command: 'rm notes.txt', description: 'x' }]]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE)/i.test(k)));
  Object.assign(env, { HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: 'stand-in', ANTHROPIC_BASE_URL: srv.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' });
  await new Promise((ok) => { const p = spawn('claude', ['-p', '--model', 'sonnet', '--strict-mcp-config', '--dangerously-skip-permissions'], { cwd: w, env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] }); const t = setTimeout(() => p.kill(), 60000); p.on('close', () => { clearTimeout(t); ok(); }); p.stdin.end(MARK); });
  srv.close();
  if (!srv.results.length) throw new Error(name + ': no tool result came back');
  return `${name}: file ${fs.existsSync(path.join(w, 'notes.txt')) ? 'kept' : 'deleted'} | ${String(srv.results[0]).replace(/\s+/g, ' ').slice(0, 160)}`;
}
const hang = 'setTimeout(() => {}, 20000)';
Promise.all([['crash', 'process.exit(1)', {}], ['crash, onFailure block', 'process.exit(1)', { onFailure: 'block' }], ['timeout', hang, {}], ['timeout, onFailure block', hang, { onFailure: 'block' }]].map(one))
  .then((r) => console.log(r.join('\n')), (e) => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }));

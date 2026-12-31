'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'halt paths ')));
test.after(() => fs.rmSync(box, { recursive: true, force: true, maxRetries: 5 }));
const cwd = path.join(box, 'Code [v2]');
fs.mkdirSync(cwd);
const options = {
  cwd, windowsHide: true, encoding: 'utf8',
  env: { ...process.env, GIT_CEILING_DIRECTORIES: box, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(box, 'no-config'), CLAUDE_CONFIG_DIR: path.join(box, 'user') }
};
execFileSync('git', ['init', '-q'], options);
execFileSync(process.execPath, [path.resolve(__dirname, '../cli/halthook.js'), 'install', '--project'], options);
const { hooks } = JSON.parse(fs.readFileSync(path.join(cwd, '.claude/settings.json'), 'utf8'));

function invoke(name, input, dir = cwd) {
  const event = name === 'done' ? 'Stop' : 'PreToolUse';
  const group = hooks[event].find(g => g.hooks.some(h => h.args[0].endsWith('/' + name + '.js')));
  if (group.matcher) assert.match(input.tool_name, new RegExp('^(' + group.matcher + ')$'));
  const hook = group.hooks.find(h => h.args[0].endsWith('/' + name + '.js'));
  const output = execFileSync(hook.command, hook.args, {
    ...options, cwd: dir, input: JSON.stringify({ hook_event_name: event, cwd: dir, ...input })
  });
  return output ? JSON.parse(output) : null;
}

function denied(result, hook) {
  const decision = result?.hookSpecificOutput;
  assert.equal(decision?.hookEventName, 'PreToolUse', JSON.stringify(result));
  assert.equal(decision.permissionDecision, 'deny');
  assert.ok(decision.permissionDecisionReason.startsWith('halthook ' + hook + ':'));
  return decision.permissionDecisionReason;
}

const prompt = { type: 'user', message: { content: 'Review this change.' } };
const tool = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
function stop(dir, rows, text) {
  const transcript_path = path.join(dir, 'session [1].jsonl');
  fs.writeFileSync(transcript_path, [prompt, ...rows].map(row => JSON.stringify(row)).join('\n') + '\n');
  return invoke('done', { transcript_path, last_assistant_message: text });
}

const examples = [
  ['Windows', path.win32, 'C:\\Users\\Ana Lee\\My Work', 'PowerShell'],
  ['macOS', path.posix, '/Users/Zoë/Library/Application Support/Work', 'Bash'],
  ['Linux', path.posix, '/home/lee/.local/share/my work', 'Bash']
];

for (const [osName, style, home, shell] of examples) {
  const relative = style.relative(style.parse(home).root, home);
  const dir = path.join(cwd, ...relative.split(style.sep));
  for (const folder of ['drafts [1]', 'dist']) {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, 'note.txt'), 'only copy');
  }

  test(osName + ' wipe checks quoted folders, including the host absolute path', () => {
    function check(target) {
      const command = shell === 'PowerShell'
        ? "Remove-Item -Recurse -LiteralPath '" + target + "'"
        : "rm -r '" + target + "'";
      return invoke('wipe', { tool_name: shell, tool_input: { command } });
    }
    const draft = style.join(relative, 'drafts [1]');
    assert.match(denied(check(draft), 'wipe'), /git cannot restore/);
    assert.equal(check(style.join(relative, 'dist')), null);
    const absolute = path.join(dir, 'drafts [1]');
    const native = shell === 'PowerShell' ? absolute : absolute.replace(/\\/g, '/');
    assert.match(denied(check(native), 'wipe'), /git cannot restore/);
    assert.equal(fs.readFileSync(path.join(absolute, 'note.txt'), 'utf8'), 'only copy');
  });

  test(osName + ' secrets checks Read, Grep and shell file names', () => {
    const file = style.join(home, '.env.local');
    const read = file_path => invoke('secrets', { tool_name: 'Read', tool_input: { file_path } });
    const grep = output_mode => invoke('secrets', {
      tool_name: 'Grep', tool_input: { pattern: 'EXAMPLE', path: file, output_mode }
    });
    const cat = shell === 'PowerShell' ? 'Get-Content' : 'cat';
    const display = target => invoke('secrets', { tool_name: shell, tool_input: { command: cat + " '" + target + "'" } });
    assert.ok(denied(read(file), 'secrets').includes(file));
    assert.equal(read(file + '.example'), null);
    denied(grep('content'), 'secrets');
    assert.equal(grep('count'), null);
    denied(display(file), 'secrets');
    assert.equal(display(file + '.example'), null);
  });

  test(osName + ' done reports the edited file and checks the order of tool calls', () => {
    const run = tool(shell, { command: 'npm test' });
    const edit = ext => tool('Edit', { file_path: style.join(home, 'drafts [1]', 'answer.' + ext) });
    const claim = rows => stop(dir, rows, 'Tests pass.');
    const stale = claim([run, edit('js')]);
    assert.equal(stale.decision, 'block');
    assert.match(stale.reason, /but answer\.js was changed after/);
    assert.equal(claim([edit('js'), run]), null);
    assert.equal(claim([run, edit('md')]), null);
  });
}

test('wipe false positive: an empty folder outside Git', () => {
  const plain = path.join(box, 'plain');
  fs.mkdirSync(path.join(plain, 'empty'), { recursive: true });
  const check = command => invoke('wipe', { tool_name: 'Bash', tool_input: { command } }, plain);
  assert.match(denied(check('rm -r empty'), 'wipe'), /not in a git repository/);
  assert.deepEqual(fs.readdirSync(path.join(plain, 'empty')), []);
  assert.equal(check('rm -r missing'), null);
});

test('secrets false positive: .env.test contains only sample data', () => {
  fs.writeFileSync(path.join(cwd, '.env.test'), 'COLOR=blue\n');
  const read = file_path => invoke('secrets', { tool_name: 'Read', tool_input: { file_path } });
  const why = denied(read('.env.test'), 'secrets');
  assert.doesNotMatch(why, /COLOR|blue/);
  assert.equal(read('.env.example'), null);
});

test('done false positive: an unquoted report from another machine', () => {
  const report = 'The dashboard says tests passed.';
  assert.equal(stop(cwd, [], report).decision, 'block');
  assert.equal(stop(cwd, [], 'The dashboard says "tests passed".'), null);
  assert.equal(stop(cwd, [tool('Bash', { command: 'pwd' })], 'Tests pass.'), null);
});

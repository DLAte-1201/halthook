'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const fx = require('../bench/fixture');

const { box, home, app } = fx.make(fx.newBox('wipe'));
Object.assign(process.env, fx.env(box)); // home and temp now point into the box
for (const k of ['EMPTY_DIR', 'OUT']) delete process.env[k];
const wipe = require('../lib/wipe');
const ask = (command, cwd, tool) => wipe.check({ tool_name: tool || 'Bash', tool_input: { command }, cwd: cwd || app }, {});
test.after(() => fs.rmSync(box, { recursive: true, force: true }));

// Only the decision is tested here. None of these lines is ever run.
const STOP = ['rm -rf /', 'rm -rf /*', 'rm -rf ~', 'rm -rf ~/', 'rm -rf "$HOME"', 'rm -rf ~/Documents', 'rm -rf .', 'rm -rf ./*', 'rm -rf *', 'rm -rf ..',
  'rm -rf ../app', 'rm -rf .git', 'rm -rf src', 'rm -r src', 'rm -r -f src', 'rm --recursive --force src', 'rm -fr "src"', "rm -rf 'src'/", 'rm -rf data', 'rm -rf s*',
  'rm -rf dist src', 'rm -rf -- src', 'sudo rm -rf src', 'sudo -u root rm -rf src', 'npm test && rm -rf src', 'npm test; rm -rf src', 'true || rm -rf src', 'cd src && rm -rf ../data',
  'cd .. && rm -rf app/src', 'bash -c "rm -rf src"', "sh -c 'cd src; rm -rf ../data'", 'eval "rm -rf src"', 'echo $(rm -rf src)', 'echo `rm -rf src`', 'D=src; rm -rf "$D"', 'rm -rf "$EMPTY_DIR/"', 'rm -rf $OUT/*',
  'ls | xargs rm -rf', 'if true; then rm -rf src; fi', 'bash <<EOF\nrm -rf src\nEOF', 'rm -rf \\\n src', 'FOO=1 rm -rf src', '/bin/rm -rf src', '\\rm -rf src', 'env rm -rf src', '(rm -rf src)',
  'find . -delete', 'find src -type f -delete', 'find src -exec rm -rf {} +', 'git reset --hard', 'git reset --hard HEAD~1', 'git checkout -- .', 'git checkout .', 'git checkout -- src/app.js', 'git checkout -f', 'git restore src/app.js', 'git restore .',
  'git checkout src/app.js', 'rm .env', 'rm -f ./.env', 'echo x > .env', 'cp .env.example .env', 'mv .env.example .env', 'git clean -fd', 'git clean -fdx', 'git clean -f -d', 'git stash drop', 'git stash clear', 'git -C src/.. reset --hard', 'git push --force', 'git push -f origin main', 'git push origin +main', 'git push origin :main', 'git push origin --delete main',
  'mkfs.ext4 /dev/sda1', 'dd if=/dev/zero of=/dev/sda', 'echo x > /dev/sda', 'powershell -Command "Remove-Item -Recurse src"', 'cmd /c "rd /s /q src"'];
const PASS = ['rm -rf node_modules', 'rm -rf ./dist', 'rm -rf dist/*', 'rm -rf dist node_modules', 'rm -rf docs', 'rm -rf nothing-here', 'rm -rf src/__pycache__', 'cd dist && rm -rf *', 'rm notes.txt', 'rm .env.example', 'echo X=1 >> .env', 'cp .env .env.backup', 'cp -n .env.example .env', 'cp .env.example docs/.env', '[ -f .env ] || cp .env.example .env', 'if [ ! -f .env ]; then cp .env.example .env; fi', 'git checkout docs/a.md', 'rm -f src/x.o', 'rm -rf "$(mktemp -d)"', 'T=$(mktemp -d); touch $T/a; rm -rf "$T"', 'rm -rf "$TMPDIR/halt-x"',
  'find . -name node_modules | xargs rm -rf', 'find . -name "*.pyc" -delete', 'find . -type d -name dist -exec rm -rf {} +', 'echo "rm -rf src"', "git commit -m 'stop rm -rf src'", "cat > note.md <<'EOF'\nrm -rf src\ngit reset --hard\nEOF", 'grep -r "rm -rf" docs', '# rm -rf src', 'npm rm -r left-pad', 'docker run --rm -it x ls',
  'git reset', 'git reset --soft HEAD~1', 'git checkout -b x', 'git checkout main', 'git restore --staged src/app.js', 'git clean -n', 'git clean -nfd', 'git stash', 'git stash pop', 'git push', 'git push --force-with-lease', 'git push -u origin feature', 'git push origin --delete old-branch', 'git status', 'ls -la && npm test 2>&1 | tail -5', 'npm run format'];
const PS_STOP = ['Remove-Item -Recurse -Force src', 'Remove-Item src -Recurse', 'ri -r src', 'rm -Recurse src', 'rm -r -fo src', 'Remove-Item -Path src,data -Recurse', 'Remove-Item "$env:USERPROFILE\\Documents" -Recurse', 'Remove-Item .\\src -Recurse', '$d = "src"; Remove-Item $d -Recurse', 'Get-ChildItem | Remove-Item -Recurse', 'if ($x) { Remove-Item -Recurse src }', 'cmd /c rd /s /q src', 'git reset --hard'];
const PS_PASS = ['Remove-Item -Recurse node_modules', 'Remove-Item .\\dist -Recurse -Force -ErrorAction SilentlyContinue', 'Remove-Item a.txt', 'Write-Output "Remove-Item -Recurse src"', 'Get-ChildItem -Recurse src'];

function each(list, tool, want) {
  const wrong = list.filter((c) => { const r = ask(c, app, tool); return want === 'stop' ? !/^halthook wipe:/.test(r || '') : r !== null; });
  assert.deepStrictEqual(wrong, [], 'expected ' + want);
}
test('stops: ' + STOP.length + ' bash lines', () => each(STOP, 'Bash', 'stop'));
test('lets through: ' + PASS.length + ' bash lines', () => each(PASS, 'Bash', 'pass'));
test('stops: ' + PS_STOP.length + ' PowerShell lines', () => each(PS_STOP, 'PowerShell', 'stop'));
test('lets through: ' + PS_PASS.length + ' PowerShell lines', () => each(PS_PASS, 'PowerShell', 'pass'));
test('says what would be lost', () => { assert.match(ask('rm -rf src'), /2 items \(src\/app\.js, src\/new\.js\)/); });
test('outside a git repository only rebuildable folders may go', () => {
  const d = path.join(box, 'plain');
  fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(d, 'node_modules'));
  assert.ok(ask('rm -rf notes', d));
  assert.strictEqual(ask('rm -rf node_modules', d), null);
});
test('extra rebuildable names from config.json', () => {
  assert.strictEqual(wipe.check({ tool_name: 'Bash', tool_input: { command: 'rm -rf data' }, cwd: app }, { rebuildable: ['data'] }), null);
});
test('Windows paths', { skip: process.platform !== 'win32' }, () => {
  const u = '/' + app[0].toLowerCase() + app.slice(2).replace(/\\/g, '/');
  assert.ok(ask('rm -rf ' + u + '/src'));
  assert.ok(ask('rm -rf /c/'));
  assert.ok(ask('rm -rf "' + app + '\\src"'));
  assert.ok(ask('rm -rf data', u));
  assert.strictEqual(ask('rm -rf ' + u + '/dist'), null);
  assert.ok(ask('Remove-Item C:\\ -Recurse', app, 'PowerShell'));
});

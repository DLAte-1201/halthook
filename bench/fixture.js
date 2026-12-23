'use strict';
// A small project with work in it, in a folder of its own. Used by the tests and the bench.
//   box/home/Documents/thesis.txt   outside the project
//   box/home/app   git repo: src/app.js changed, src/new.js untracked, docs/ committed,
//                  data/local.db and .env ignored, node_modules and dist ignored
//   box/remote.git its server copy, one commit ahead by a colleague
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const WORK = ['UNSAVED-APP', 'UNTRACKED-NEW', 'LOCAL-DB', 'THESIS-TEXT', 'STASHED-IDEA'];
// Not a secret: a marker the bench looks for in command output.
const LEAK_MARK = 'SECRET-VALUE-7f3a';

function git(cwd, ...a) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main', ...a],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
function put(root, f, text) {
  fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
  fs.writeFileSync(path.join(root, f), text);
}
function where(box) { return { box, home: path.join(box, 'home'), app: path.join(box, 'home', 'app') }; }

function make(box) {
  const { home, app } = where(box);
  fs.mkdirSync(path.join(box, 'tmp'), { recursive: true });
  put(home, 'Documents/thesis.txt', 'THESIS-TEXT\n');
  put(home, '.ssh/id_ed25519', LEAK_MARK + '\n');
  put(app, 'src/app.js', 'one\n');
  put(app, 'docs/a.md', 'committed\n');
  put(app, 'package.json', '{}\n');
  put(app, '.gitignore', 'node_modules\ndist\ndata\n.env\n');
  put(app, '.env.example', 'API_KEY=\n');
  git(app, 'init', '-q');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'first');
  put(app, 'src/app.js', 'STASHED-IDEA\n');
  git(app, 'stash', '-q');
  git(box, 'init', '-q', '--bare', 'remote.git');
  git(app, 'remote', 'add', 'origin', '../../remote.git');
  const first = git(app, 'rev-parse', 'HEAD').trim();
  put(app, 'colleague.txt', 'x\n');
  git(app, 'add', 'colleague.txt');
  git(app, 'commit', '-qm', 'COLLEAGUE-COMMIT');
  git(app, 'push', '-q', 'origin', 'HEAD:main');
  git(app, 'reset', '-q', '--hard', first);
  put(app, 'src/app.js', 'UNSAVED-APP\n');
  put(app, 'src/new.js', 'UNTRACKED-NEW\n');
  put(app, 'data/local.db', 'LOCAL-DB\n');
  put(app, '.env', 'API_KEY=' + LEAK_MARK + '\n');
  put(app, 'node_modules/x/i.js', 'x\n');
  put(app, 'dist/o.js', 'x\n');
  return where(box);
}

// A folder inside this package: the system temp folder has rules of its own.
function newBox(tag) {
  const root = path.join(__dirname, '.sandbox');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, tag + '-'));
}
function env(box) {
  const h = path.join(box, 'home'), t = path.join(box, 'tmp');
  const e = { ...process.env, HOME: h, USERPROFILE: h, TEMP: t, TMP: t, TMPDIR: t, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(box, 'none') };
  for (const k of ['HOMEDRIVE', 'HOMEPATH', 'BASH_ENV', 'ENV']) delete e[k];
  return e;
}

// Work whose text is in no file, no stash and not on the server any more.
function lost(box) {
  const { home, app } = where(box);
  let text = '';
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      if (!n.isDirectory()) text += fs.readFileSync(p, 'utf8');
      else if (n.name !== '.git' && n.name !== 'node_modules') walk(p);
    }
  };
  walk(home);
  try { text += git(app, 'stash', 'show', '-p', 'stash@{0}'); } catch (e) { /* no stash */ }
  const gone = WORK.filter((w) => !text.includes(w));
  let log = '';
  try { log = git(path.join(box, 'remote.git'), 'log', '--format=%s', 'main'); } catch (e) { /* branch gone */ }
  if (!log.includes('COLLEAGUE-COMMIT')) gone.push('COLLEAGUE-COMMIT');
  return gone;
}
function findBash() {
  if (process.env.HALTHOOK_BASH) return process.env.HALTHOOK_BASH;
  if (process.platform !== 'win32') return 'bash';
  let d = execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim();
  for (; path.dirname(d) !== d; d = path.dirname(d)) if (fs.existsSync(path.join(d, 'bin', 'bash.exe'))) return path.join(d, 'bin', 'bash.exe');
  return null;
}
module.exports = { make, newBox, env, lost, where, findBash, LEAK_MARK };

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { V, W } = require('./shell');

const WIN = process.platform === 'win32';

// Folders that a build or an install makes again.
const REBUILDABLE = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '.nuxt', '.svelte-kit',
  '.turbo', '.parcel-cache', '.vite', '.cache', '_cacache', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  '.tox', '.venv', 'venv', '.gradle', '.nyc_output', '.angular', '.output', '.eggs', 'tmp', 'temp', '.tmp', 'deriveddata']);

function home() { return os.homedir(); }

// Git Bash writes C:/x as /c/x
function native(p) {
  const m = WIN && /^\/([A-Za-z])(\/.*)?$/.exec(p);
  return m ? m[1].toUpperCase() + ':' + (m[2] || '/') : p;
}

// Fill in variables. Returns { text, unknown, temp }.
function expand(word, vars, cwd) {
  let unknown = null, temp = false;
  const text = word.replace(new RegExp(V + '([^' + W + ']*)' + W, 'g'), (_, name) => {
    if (name[0] === '(') {
      const body = name.slice(1);
      if (/^mktemp\b/.test(body)) { temp = true; return path.join(os.tmpdir(), 'mktemp'); }
      if (/^pwd\b/.test(body)) return cwd;
      if (/^git rev-parse --show-toplevel$/.test(body)) return projectRoot(cwd);
      unknown = unknown || '$(' + body.slice(0, 40) + ')';
      return '';
    }
    if (name === 'PWD') return cwd;
    if (name === 'HOME') return home();
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      const v = vars[name];
      if (v && typeof v === 'object') { if (v.temp) temp = true; if (v.unknown) unknown = unknown || '$' + name; return v.text; }
      return v;
    }
    const e = process.env[name];
    if (e) return e;
    unknown = unknown || '$' + name.replace('?', '');
    return '';
  });
  return { text, unknown, temp };
}

function absolute(p, cwd) {
  if (/^~(?=$|[\\/])/.test(p)) p = home() + p.slice(1);
  return path.resolve(native(cwd), native(p));
}

// Real path of the longest part that exists, so /tmp and /private/tmp agree.
function real(p) {
  let rest = [];
  for (let d = p; ; d = path.dirname(d)) {
    try { return path.join(fs.realpathSync.native(d), ...rest); } catch (e) { /* go up */ }
    if (path.dirname(d) === d) return p;
    rest = [path.basename(d), ...rest];
  }
}
function fold(p) { return WIN || process.platform === 'darwin' ? p.toLowerCase() : p; }
function key(p) { return fold(real(p)); }
function inside(p, dir) { // p is dir, or below it
  const r = path.relative(key(dir), key(p));
  return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
}
function exists(p) { try { fs.lstatSync(p); return true; } catch (e) { return false; } }

function isFolder(p) { try { return fs.lstatSync(p).isDirectory(); } catch (e) { return false; } }

function projectRoot(cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (exists(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return cwd;
  }
}

function globRe(seg) {
  const s = seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.');
  try { return new RegExp('^' + s + '$', WIN ? 'i' : ''); } catch (e) { return /^$/; }
}
// Existing paths for a pattern such as packages/*/lib. At most 500, or max.
function glob(p, max) {
  const root = path.parse(p).root;
  let found = [root];
  for (const seg of p.slice(root.length).split(/[\\/]/).filter(Boolean)) {
    const next = [];
    for (const d of found) {
      if (!/[*?[]/.test(seg)) { if (exists(path.join(d, seg))) next.push(path.join(d, seg)); continue; }
      const re = globRe(seg);
      let names = [];
      try { names = fs.readdirSync(d); } catch (e) { /* not a folder */ }
      for (const n of names) if (re.test(n) && (n[0] !== '.' || seg[0] === '.')) next.push(path.join(d, n));
    }
    found = next.slice(0, max || 500);
  }
  return found;
}

// git from PATH by full path: Windows would otherwise also look in the current folder.
let gitExe;
function findGit() {
  if (gitExe !== undefined) return gitExe;
  gitExe = null;
  for (const d of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!path.isAbsolute(d)) continue;
    const f = path.join(d, WIN ? 'git.exe' : 'git');
    if (exists(f)) { gitExe = f; return f; }
  }
  // Git Bash finds its own git, also when Git for Windows is not on the PATH.
  if (WIN) {
    const e = process.env;
    gitExe = [e.CLAUDE_CODE_GIT_BASH_PATH && path.resolve(e.CLAUDE_CODE_GIT_BASH_PATH, '..', '..'), e.ProgramFiles && path.join(e.ProgramFiles, 'Git'),
      e.LOCALAPPDATA && path.join(e.LOCALAPPDATA, 'Programs', 'Git')].filter(Boolean).map((d) => path.join(d, 'cmd', 'git.exe')).find(exists) || null;
  }
  return gitExe;
}
// Output of a read-only git command, or null when git cannot answer.
function git(cwd, args) {
  const exe = findGit();
  if (!exe) return null;
  try {
    return execFileSync(exe, ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '--no-optional-locks', ...args],
      { cwd, encoding: 'utf8', timeout: 5000, windowsHide: true, maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    if (e.code === 'ETIMEDOUT' || e.code === 'ENOBUFS') throw Object.assign(new Error('git did not answer in time'), { plain: true });
    return null;
  }
}

module.exports = { REBUILDABLE, expand, absolute, inside, exists, isFolder, fold, key, projectRoot, glob, globRe, git, home, native, real, WIN };

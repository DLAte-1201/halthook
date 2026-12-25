'use strict';
// wipe: stop a command that destroys work nobody can bring back.
// The rule: a folder may go if git can restore it or a build can make it again.
const os = require('os');
const path = require('path');
const { commands } = require('./shell');
const P = require('./paths');
const { isSecret } = require('./secrets');

const ASK = ' If this is really wanted, ask the user to run it in their own terminal.';

function check(input, cfg) {
  const tool = input.tool_name;
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const src = String((input.tool_input || {}).command || '');
  const cwd = P.native(input.cwd || process.cwd());
  const ctx = { start: cwd, cwd, vars: {}, root: P.projectRoot(cwd),
    rebuildable: new Set([...P.REBUILDABLE, ...((cfg && cfg.rebuildable) || []).map((s) => String(s).toLowerCase())]) };
  // [ -f .env ] || cp .env.example .env   only runs when the file is missing
  ctx.guarded = /(\[\[?|\btest)\s+-[fe]\s+[^&|;]+\|\||(\[\[?|\btest)\s+!\s+-[fe]\s+[^&|;]+(&&|;\s*then)/.test(src);
  for (const c of commands(src, tool === 'PowerShell' ? 'ps' : 'bash')) {
    const why = one(c, ctx);
    if (why) return 'halthook wipe: ' + why + ASK;
  }
  return null;
}

function one(c, ctx) {
  for (const [k, v] of c.assign) ctx.vars[k] = P.expand(v, ctx.vars, ctx.cwd);
  const ps = c.mode === 'ps';
  if (ps && c.args[0] === '=') { // $dir = "..."
    const m = /^\u0002(\w+)\u0003$/.exec(c.first);
    if (m) ctx.vars[m[1]] = c.args.length === 2 ? P.expand(c.args[1], ctx.vars, ctx.cwd) : { text: '', unknown: true };
    return null;
  }
  const n = c.name;
  for (const r of c.redirs) {
    if (r.target && r.op[0] === '>' && /^\/dev\/(sd|nvme|hd|vd|disk|mmcblk)/.test(r.target)) return 'this writes over the disk ' + r.target + '.';
  }
  if (['cd', 'pushd', 'set-location', 'sl', 'chdir'].includes(n)) {
    const to = c.args.filter((a) => !/^-|^\/d$/i.test(a))[0];
    const e = P.expand(to === undefined ? '~' : to, ctx.vars, ctx.cwd);
    if (!e.unknown) ctx.cwd = P.absolute(e.text, ctx.cwd);
    return null;
  }
  if (/^mkfs(\.|$)/.test(n) || n === 'diskpart' || n === 'format-volume' || n === 'clear-disk' ||
      (n === 'format' && c.args.some((a) => /^[a-z]:$/i.test(a)))) return n + ' erases a whole disk.';
  if (n === 'dd' && c.args.some((a) => /^of=(\/dev\/(sd|nvme|hd|vd|r?disk|mmcblk)|\\\\\.\\)/i.test(a))) return 'dd would write over a whole disk.';
  if (n === 'git') return gitRule(c, ctx);
  const env = ctx.guarded ? null : envFile(c, ctx);
  if (env) return env;
  if (n === 'find') return findRule(c, ctx);

  let targets = null, single = false;
  if (n === 'remove-item' || n === 'ri' || (ps && ['rm', 'rmdir', 'rd', 'del', 'erase'].includes(n))) {
    const slash = c.args.some((a) => /^\/s$/i.test(a));
    if (!slash && !c.args.some((a) => /^-r(e(c(u(r(s(e)?)?)?)?)?)?(:\$?true)?$/i.test(a) || (n === 'rm' && /^-(rf|fr)$/i.test(a)))) single = true;
    targets = c.args.filter((a, i) => !/^-/.test(a) && !((slash || single) && /^\/[a-z]$/i.test(a)) &&
      !/^-(erroraction|ea|filter|include|exclude)$/i.test(c.args[i - 1] || ''));
  } else if (n === 'rm' || n === 'shred') {
    let flags = true, rec = false;
    targets = [];
    for (const a of c.args) {
      if (flags && a === '--') flags = false;
      else if (flags && /^-/.test(a)) { if (a === '--recursive' || /^-[a-z]*r/i.test(a) && !/^--/.test(a)) rec = true; }
      else targets.push(a);
    }
    single = !rec;
  } else return null;
  if (single) return wildcards(targets, c, ctx);

  if (!targets.length) {
    if (!c.viaXargs && !c.prev) return null;
    const p = c.prev;
    const named = p ? p.args.filter((a, i) => /^-(i?name|filter|include)$/i.test(p.args[i - 1] || '')) : [];
    if (named.length && named.every((x) => ctx.rebuildable.has(x.toLowerCase()))) return null;
    return 'this deletes folders from a list that cannot be checked first. Name the folders.';
  }
  for (const t of targets) { const why = target(t, ctx); if (why) return why; }
  return null;
}

// .env and key files are in no repository, so losing one is final.
function envFile(c, ctx) {
  const plain = c.args.filter((a) => !/^-/.test(a));
  let hit = [];
  if (['rm', 'del', 'remove-item', 'ri', 'unlink', 'shred'].includes(c.name)) hit = plain;
  else if (['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item'].includes(c.name) && !c.args.some((a) => /^(-n|--no-clobber|-[a-z]*b|--backup.*)$/.test(a))) hit = plain.slice(1).slice(-1);
  hit = hit.concat(c.redirs.filter((r) => r.op === '>' && r.target).map((r) => r.target));
  for (const w of hit) {
    const e = P.expand(w, ctx.vars, ctx.cwd);
    if (e.unknown || !isSecret(e.text, {})) continue;
    const p = P.absolute(e.text, ctx.cwd);
    if (!P.exists(p) || (P.git(path.dirname(p), ['ls-files', '--', p]) || '').trim()) continue;
    return '"' + p + '" is not in git, so its values would be gone. Copy it to ' + path.basename(p) + '.backup first, or add lines with >>.';
  }
  return null;
}

// rm notes/* and Remove-Item *.txt: no -r, but as many files as the pattern finds. One named file passes.
function wildcards(targets, c, ctx) {
  const values = (re) => { // of -Include and the like
    let on = false;
    return c.args.filter((a) => { if (/^-/.test(a)) { on = re.test(a); return false; } return on; });
  };
  const inc = values(/^-(include|filter)$/i), exc = values(/^-exclude$/i);
  for (const t of targets) {
    if (!/[*?[]/.test(t.replace(/\u0002[^\u0003]*\u0003/g, '')) || inc.includes(t) || exc.includes(t)) continue;
    const e = P.expand(t, ctx.vars, ctx.cwd);
    if (e.temp && !e.unknown) continue;
    if (e.unknown) return 'the value of ' + e.unknown + ' is not known, so this pattern could match anything. Write the full path.';
    const files = P.glob(P.absolute(e.text, ctx.cwd), 20000).filter((f) => {
      const b = path.basename(f);
      return !P.isFolder(f) && !JUNK.test(b) && (!inc.length || inc.some((x) => P.globRe(x).test(b))) && !exc.some((x) => P.globRe(x).test(b));
    });
    const why = judgeFiles(files, e.text, ctx);
    if (why) return why;
  }
  return null;
}

// Files a compiler or an editor makes again.
const JUNK = /\.(o|obj|py[co]|class|tmp|swp)$/i;

// One question to git per folder, however many files.
function judgeFiles(files, pattern, ctx) {
  const show = '"' + pattern + '"', folders = new Map();
  for (const f of files) { const d = path.dirname(f); if (folders.has(d)) folders.get(d).push(path.basename(f)); else folders.set(d, [path.basename(f)]); }
  for (const [d, names] of folders) {
    if (d.split(/[\\/]/).includes('.git')) {
      if (names.every((x) => /\.lock$/.test(x))) continue;
      return 'this deletes git history in "' + d + '".';
    }
    if (isRebuildable(d, ctx)) continue;
    if (!P.inside(d, ctx.root)) {
      if (temps().some((t) => P.inside(d, t))) continue;
      return show + ' matches ' + list(names) + ' outside this project.';
    }
    const out = P.git(d, ['status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=normal', '--', '.']);
    if (out === null) return show + ' matches ' + list(names) + ' outside a git repository, so nothing can restore them. Copy them elsewhere first.';
    const top = P.key(P.projectRoot(d)), here = P.key(d);
    const dirty = new Set(entries(out).map((x) => P.fold(path.join(top, x.file)).replace(/[\\/]$/, '')));
    let whole = false; // this folder, or one above it, is untracked or ignored as a whole
    for (let u = here; !whole && u.length > top.length; u = path.dirname(u)) whole = dirty.has(u);
    const lost = whole ? names : names.filter((x) => dirty.has(P.fold(path.join(here, x))));
    if (lost.length) return show + ' matches ' + list(lost) + ' that git cannot restore. Commit or copy that first.';
  }
  return null;
}

const temps = () => (P.WIN ? [os.tmpdir()] : [os.tmpdir(), '/tmp', '/var/tmp']);

function target(word, ctx) {
  const e = P.expand(word, ctx.vars, ctx.cwd);
  if (e.temp && !e.unknown) return null;
  if (e.unknown) return 'the value of ' + e.unknown + ' is not known, so this could delete anything. Write the full path.';
  if (!e.text) return null;
  let p = P.absolute(e.text, ctx.cwd);
  // folder/* means everything in the folder
  while (/^(\*+|\.\*|\.\[!\.\]\*|\{\*,\.\*\})$/.test(path.basename(p))) p = path.dirname(p);
  if (/[*?[]/.test(p)) {
    for (const q of P.glob(p)) { const why = judge(q, ctx); if (why) return why; }
    return null;
  }
  return judge(p, ctx);
}

function judge(p, ctx) {
  const show = '"' + p + '"';
  if (path.parse(p).root === p) return 'this deletes the whole drive ' + show + '.';
  if (P.inside(P.home(), p)) return 'this deletes the home folder ' + show + '.';
  if (P.inside(ctx.start, p) || P.inside(ctx.root, p)) return 'this deletes the project folder itself, ' + show + '.';
  if (p.split(/[\\/]/).includes('.git')) return 'this deletes git history in ' + show + '.';
  if (!P.exists(p)) return null;
  if (isRebuildable(p, ctx)) return null;
  if (!P.inside(p, ctx.root)) {
    if (temps().some((t) => P.inside(p, t) && !P.inside(t, p))) return null;
    return show + ' is outside this project.';
  }
  const lost = notInGit(p, ctx);
  if (lost === null) return show + ' is not in a git repository, so it cannot be restored. Copy it elsewhere first.';
  if (lost.length) return show + ' holds ' + list(lost) + ' that git cannot restore. Commit or copy that first.';
  return null;
}

function isRebuildable(p, ctx) {
  const rel = P.inside(p, ctx.root) ? path.relative(P.real(ctx.root), P.real(p)) : p.slice(path.parse(p).root.length);
  const segs = rel.toLowerCase().split(/[\\/]/).filter(Boolean);
  if (P.inside(p, ctx.root)) return segs.some((s) => ctx.rebuildable.has(s));
  return ctx.rebuildable.has(segs[segs.length - 1]) && !['tmp', 'temp', 'out', 'build'].includes(segs[segs.length - 1]);
}

// Files under p that are changed, untracked or ignored. null: git cannot say.
function notInGit(p, ctx) {
  const out = P.git(path.dirname(p), ['status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=normal', '--', p]);
  if (out === null) return null;
  return entries(out).filter((x) => !(x.code === '!!' && x.file.toLowerCase().split('/').some((s) => ctx.rebuildable.has(s)))).map((x) => x.file);
}
function entries(z) {
  const a = z.split('\0').filter(Boolean), out = [];
  for (let i = 0; i < a.length; i++) {
    out.push({ code: a[i].slice(0, 2), file: a[i].slice(3) });
    if (/[RC]/.test(a[i].slice(0, 2))) i++;
  }
  return out;
}
function list(files) {
  const n = files.length;
  return n + (n === 1 ? ' item (' : ' items (') + files.slice(0, 3).join(', ') + (n > 3 ? ', ...' : '') + ')';
}

function gitRule(c, ctx) {
  let cwd = ctx.cwd;
  const a = c.args.slice();
  while (a.length && /^-/.test(a[0])) {
    const f = a.shift();
    if (f === '-C') { const e = P.expand(a.shift() || '', ctx.vars, ctx.cwd); if (!e.unknown) cwd = P.absolute(e.text, cwd); }
    else if (f === '-c' || f === '--git-dir' || f === '--work-tree') a.shift();
  }
  const sub = a.shift();
  const has = (re) => a.some((x) => re.test(x));
  const changed = (paths) => {
    const out = P.git(cwd, ['status', '--porcelain', '-z', '--untracked-files=no', ...(paths.length ? ['--', ...paths] : [])]);
    return out === null ? [] : entries(out);
  };
  const names = (l) => list(l.map((x) => x.file));
  // A file that is not there has nothing to lose, unless a version waits in the index and this command replaces that too.
  const gone = (x, index) => (/^[^U]D$/.test(x.code) && (!index || / |D/.test(x.code[0]))) ||
    (x.code === 'D ' && !P.exists(path.join(P.projectRoot(cwd), x.file)));
  const plain = () => a.map((x) => P.expand(x, ctx.vars, cwd).text).filter((x) => x && !/^-/.test(x));

  if (sub === 'reset' && has(/^--hard$/)) {
    const l = changed([]);
    if (l.length) return 'git reset --hard throws away uncommitted changes in ' + names(l) + '. Commit or stash first.';
  }
  if (sub === 'checkout' || sub === 'restore' || sub === 'switch') {
    const force = has(/^(-f|--force|--discard-changes)$/);
    let paths = [];
    if (sub === 'checkout') paths = a.includes('--') ? a.slice(a.indexOf('--') + 1) : plain().filter((x) => x === ':/' || P.exists(P.absolute(x, cwd)));
    else if (sub === 'restore' && !(has(/^(--staged|-S)$/) && !has(/^(--worktree|-W)$/))) paths = plain();
    if (force || paths.length) {
      const index = sub === 'restore' ? has(/^(--staged|-[A-Z]*S[A-Z]*)$/)
        : a.slice(0, a.includes('--') ? a.indexOf('--') : a.length).some((x) => !/^-/.test(x) && !paths.includes(P.expand(x, ctx.vars, cwd).text));
      let l = changed(force ? [] : paths.map((x) => P.expand(x, ctx.vars, cwd).text));
      if (!force) l = l.filter((x) => !gone(x, index));
      if (l.length) return 'git ' + sub + ' throws away uncommitted changes in ' + names(l) + '. Commit or stash first.';
    }
  }
  if (sub === 'clean' && has(/^(-[a-z]*f[a-z]*|--force)$/i) && !has(/^(-[a-z]*n[a-z]*|--dry-run)$/)) {
    const out = P.git(cwd, ['clean', '-n', ...a.filter((x) => !/^(--force|-q|--quiet)$/.test(x)).map((x) => (/^-[a-z]+$/i.test(x) ? x.replace(/[fq]/g, '') : x)).filter((x) => x !== '-')]);
    const l = (out || '').split('\n').map((x) => /^Would remove (.*)$/.exec(x)).filter(Boolean).map((m) => m[1])
      .filter((f) => !f.toLowerCase().split('/').some((s) => ctx.rebuildable.has(s)));
    if (l.length) return 'git clean deletes ' + list(l) + ' that git never stored. Commit or move them first.';
  }
  if (sub === 'stash' && /^(drop|clear)$/.test(a[0] || '')) {
    if ((P.git(cwd, ['stash', 'list']) || '').trim()) return 'git stash ' + a[0] + ' deletes stashed work.';
  }
  if (sub === 'push') {
    if (has(/^(-[a-z]*f[a-z]*|--force|--mirror)$/) || plain().slice(1).some((x) => x[0] === '+')) return 'a forced push can delete other people\'s commits on the server. Use --force-with-lease.';
    if ((has(/^(-d|--delete)$/) && plain().slice(1).some((x) => /^(main|master)$/.test(x))) || has(/^:(refs\/heads\/)?(main|master)$/)) return 'this deletes the main branch on the server.';
  }
  return null;
}

function findRule(c, ctx) {
  const a = c.args;
  const del = a.includes('-delete');
  const i = a.findIndex((x) => /^-(exec|execdir|ok)$/.test(x));
  const rm = i >= 0 && /(^|\/)rm$/.test(a[i + 1] || '');
  if (!del && !rm) return null;
  const names = a.filter((x, j) => /^-(i?name|i?path|i?regex|i?wholename)$/.test(a[j - 1] || ''));
  if (names.some((x) => !/^\*?$/.test(x))) return null; // narrowed by name
  const starts = [];
  for (const x of a) { if (/^[-(!]/.test(x)) break; starts.push(x); }
  for (const s of starts.length ? starts : ['.']) { const why = target(s, ctx); if (why) return why; }
  return null;
}

module.exports = { check };

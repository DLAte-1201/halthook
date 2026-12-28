'use strict';
// wipe: stop a command that destroys work nobody can bring back.
// The rule: a folder may go if git can restore it or a build can make it again.
const os = require('os');
const path = require('path');
const { commands, copyPaths, gitArgs, actionCommands } = require('./shell');
const P = require('./paths');
const { isSecret } = require('./secrets');

const ASK = ' If this is really wanted, ask the user to run it in their own terminal.';

function check(input, cfg) {
  const tool = input.tool_name;
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const src = String((input.tool_input || {}).command || '');
  const cwd = P.native(input.cwd || process.cwd());
  const ctx = { cfg, start: cwd, cwd, vars: Object.create(null), root: P.projectRoot(cwd),
    rebuildable: new Set([...P.REBUILDABLE, ...((cfg && cfg.rebuildable) || []).map((s) => String(s).toLowerCase())]) };
  const lines = commands(src, tool === 'PowerShell' ? 'ps' : 'bash');
  // Only excuse a single guarded copy, to exactly the path tested.
  const guard = /^\s*(?:if\s+)?(?:\[\[?|test)\s+(!\s+)?-[fe]\s+(\S+)\s*(?:\]\]?)?\s*(\|\||&&|;\s*then)\s*(?:cp|mv)\s/.exec(src);
  ctx.guardPath = lines[0]?.args.find((x,i,a) => /^-[fe]$/.test(a[i-1]));
  ctx.guarded = guard && !!guard[1] === (guard[3] !== '||') && lines[1];
  const why = block(lines,ctx);
  return why ? 'halthook wipe: ' + why + ASK : null;
}

// Bind the loop variable for the entire body, including cd and find.
function block(lines,ctx) {
  const stack=[];
  for (let i=0;i<lines.length;i++) {
    const c=lines[i];
    if (c.leave) { ctx=stack.pop(); continue; }
    if (c.enter) { stack.push(ctx); ctx={...ctx,vars:Object.assign(Object.create(null),ctx.vars)}; }
    if (c.name==='for') {
      const key=c.args[0];
      delete ctx.vars[key];
      let end=i+1,depth=1;
      for (;end<lines.length;end++) {
        if (lines[end].name==='for') depth++;
        if (lines[end].name==='done' && !--depth) break;
      }
      const body=lines.slice(i+1,end);
      const values=[];
      if (c.args[1]==='in') {
        for (const word of c.patterns.slice(2)) {
          if (!braces(word,values)) { values.push('\u0002?\u0003'); break; }
        }
      }
      if (!values.length) values.push('\u0002?\u0003');
      const start=ctx.cwd;
      for (const value of values) {
        ctx.cwd=start;
        const v=P.pattern(value,ctx.vars,start);
        ctx.vars[key]={...v,glob:/[*?[]/.test(v.text)};
        const why=block(body,ctx);
        if (why) return why;
      }
      i=end;
      continue;
    }
    const why=one(c.mode==='ps' ? {...c} : c,ctx);
    if (why) return why;
  }
  return null;
}

function one(c, ctx) {
  for (const [k, v] of c.assign) ctx.vars[k] = P.expand(v, ctx.vars, ctx.cwd);
  const ps = c.mode === 'ps';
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
  if (n === 'git') return gitRule(c, ctx) || (c.redirs.length ? envFile(c,ctx) : null);
  if (ps && /^(remove-item|rm|ri|rd|rmdir|del|erase)$/.test(n)) {
    if (c.args.some(a => /^-whatif(?::(?:true|\u0002true\u0003))?$/i.test(a))) return null;
    // A comma continues the same parameter. A later positional target
    // must not become an exclusion, even when its spelling is identical.
    c.include = []; c.exclude = [];
    let filter;
    c.args = c.patterns.filter((a,i) => {
      if (!c.continued[i]) {
        const prev = c.args[i-1];
        filter = /^-(filter|include)$/i.test(prev) ? c.include : /^-exclude$/i.test(prev) ? c.exclude : null;
      }
      if (!filter) return true;
      const v = P.expand(a,ctx.vars,ctx.cwd);
      if (!v.unknown) filter.push(v.text);
      return false;
    }).map(a => a.replace(/^-(literalpath|path):/i,''));
  }
  const env = envFile(c, ctx);
  if (env) return env;
  if (n === 'find') return findRule(c, ctx);

  let targets = null, single = false;
  if (c.mode==='cmd' && /^(rd|rmdir|del|erase)$/.test(n)) {
    const files=/^(del|erase)$/.test(n);
    const recursive=c.args.some(x=>/\/s(?:\/|$)/i.test(x));
    if (!files && !recursive) return null;
    targets=c.patterns.filter(x=>!x.startsWith('/')).map(t=>{
      t=t.replace(/\\/g,'/').replace(/\*\.\*$/,'*');
      if (files && P.isFolder(P.absolute(P.literal(t),ctx.cwd))) t+='/*';
      return t;
    });
    single=files && !recursive;
    // DEL /S applies the final filename in every subdirectory of its parent.
    if (files && recursive) {
      const rest=[];
      for (const t of targets) {
        const e=P.pattern(t,ctx.vars,ctx.cwd);
        const p=P.absolutePattern(e.text, ctx.cwd), name=path.basename(p);
        if (e.unknown || /[*?[]/.test(path.dirname(p)) || name==='*') {
          rest.push(t);
          continue;
        }
        const why=walkFind(P.literal(path.dirname(p)),name,false,false,ctx,true);
        if (why) return why;
      }
      targets=rest;
    }
  } else if (n === 'remove-item' || n === 'ri' || (ps && ['rm', 'rmdir', 'rd', 'del', 'erase'].includes(n))) {
    const slash = c.args.some((a) => /^\/(?:[a-z]+\/)*s(?:\/[a-z]+)*$/i.test(a));
    if (!slash && !c.args.some((a) => /^-r(e(c(u(r(s(e)?)?)?)?)?)?(?::(?:true|\u0002true\u0003))?$/i.test(a) || (n === 'rm' && /^-(rf|fr)$/i.test(a)))) single = true;
    targets = c.args.filter((a, i) => !/^-/.test(a) && !((slash || single) && /^(?:\/[a-z])+$/i.test(a)) &&
      !/^-(erroraction|ea)$/i.test(c.args[i - 1] || ''));
  } else if (n === 'rm' || n === 'shred') {
    let flags = true, rec = false;
    targets = [];
    for (const [i,a] of c.args.entries()) {
      if (flags && a === '--') flags = false;
      else if (flags && /^-/.test(a)) { if (a === '--recursive' || /^-[a-z]*r/i.test(a) && !/^--/.test(a)) rec = true; }
      else targets.push(c.patterns[i]);
    }
    single = !rec;
  } else return null;
  if (ps && c.patterns.some(a => /^-literalpath(:|$)/i.test(a))) {
    if (single) return null;
    targets = targets.map(t => t.replace(/[*?[]/g,ch => String.fromCharCode(ch.charCodeAt(0)+0xe000)));
  }
  if (c.mode==='bash') {
    const expanded=[];
    for (const word of targets) {
      if (!braces(word,expanded)) {
        const why=uncertain(word,ctx);
        if (why) return why;
      }
    }
    targets=expanded;
  }
  if (single) return wildcards(targets,c,ctx);
  const fromList=c.viaXargs && (!c.placeholder || targets.some(t=>P.literal(t).includes(c.placeholder)));
  if (fromList || (!targets.length && c.prev)) {
    const p=c.prev;
    const why=p?.name==='find' ? findRule(p,ctx,true) : uncertain('',ctx);
    if (why) return why;
  }
  for (const t of targets) {
    if (c.placeholder && P.literal(t)===c.placeholder) continue;
    const why=c.placeholder && t.includes(c.placeholder)
      ? uncertain(t.replace(c.placeholder,'*'),ctx) : target(t,ctx,c.mode!=='bash');
    if (why) return why;
  }
  return null;
}

// Only unquoted braces reach here. Bound both products and ranges.
function braces(word,out,depth=0) {
  if (depth>16 || (depth && out.length>=512)) return false;
  if (!word.includes('{')) { out.push(word); return true; }
  const m=/\{([^{}]*,[^{}]*|[^{}]*\.\.[^{}]*)\}/.exec(word);
  if (!m) { out.push(word); return true; }
  const options=m[1].split(',');
  if (options.length===1) return false;
  return options.every(x=>braces(word.slice(0,m.index)+x+word.slice(m.index+m[0].length),out,depth+1));
}

// For a list or computed target, check the reachable directory for actual work.
function uncertain(word,ctx) {
  const head=word.split(/[\u0002\ue002*?[{]/,1)[0];
  const prefix=head.slice(0,Math.max(head.lastIndexOf('/'),head.lastIndexOf(path.sep))+1);
  const dir=P.absolute(P.literal(prefix),ctx.cwd);
  if (!P.exists(dir) || isRebuildable(dir,ctx)) return null;
  const out=P.git(dir,['status','--porcelain','-z','--ignored=matching','--untracked-files=all','--','.']);
  if (out===null) return require('fs').readdirSync(dir).length ? 'this may delete files outside git in "'+dir+'".' : null;
  const lost=entries(out).filter(x=>x.code[1]!=='D' && !JUNK.test(x.file) &&
    !x.file.split('/').some(part=>ctx.rebuildable.has(part.toLowerCase())));
  return lost.length ? 'this may delete '+list(lost.map(x=>x.file))+' that git cannot restore.' : null;
}

// .env and key files are in no repository, so losing one is final.
function envFile(c, ctx) {
  if (!c.redirs.length && !/^(rm|del|erase|remove-item|ri|unlink|shred|cp|mv|copy|move|copy-item|move-item|tee|set-content|clear-content|out-file|git)$/.test(c.name)) return null;
  const plain = copyPaths(c.args);
  let hit = [];
  if (['rm', 'del', 'erase', 'remove-item', 'ri', 'unlink', 'shred'].includes(c.name)) hit = plain;
  else if (['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item'].includes(c.name) && !c.args.some((a) => /^(-n|--no-clobber|-[a-z]*b|--backup.*)$/.test(a))) hit = c === ctx.guarded && plain.at(-1) === ctx.guardPath ? [] : plain.slice(1).slice(-1);
  else if (c.name==='tee' && !c.args.some(x=>/^(-[a-z]*a|--append)$/.test(x))) hit=plain;
  else if (/^(set-content|clear-content|out-file)$/.test(c.name) && !c.args.some(x=>/^-(append|noclobber|whatif)$/i.test(x))) {
    const i=c.args.findIndex(x=>/^-(literalpath|path|filepath)$/i.test(x));
    hit=i<0 ? plain.slice(0,1) : c.args.slice(i+1,i+2);
  }
  hit = hit.concat(c.redirs.filter((r) => r.op === '>' && r.target).map((r) => r.target));
  for (const w of hit) {
    const e = P.expand(w, ctx.vars, ctx.cwd);
    if (e.unknown || !isSecret(e.text, ctx.cfg)) continue;
    const p = P.absolute(P.literal(c.mode==='bash' ? e.text : e.text.replace(/\\/g,'/')), ctx.cwd);
    if (!P.exists(p) || (P.git(path.dirname(p), ['--literal-pathspecs','ls-files', '--', p]) || '').trim()) continue;
    return '"' + p + '" is not in git, so its values would be gone. Copy it to ' + path.basename(p) + '.backup first, or add lines with >>.';
  }
  return null;
}

// rm notes/* and Remove-Item *.txt: no -r, but as many files as the pattern finds. One named file passes.
function wildcards(targets, c, ctx) {
  const inc = (c.include || []).map(P.globRe), exc = (c.exclude || []).map(P.globRe);
  for (const t of targets) {
    const e = P.pattern(t, ctx.vars, ctx.cwd);
    if (c.mode!=='bash') e.text=e.text.replace(/\\/g,'/');
    if (!/[*?[]/.test(e.text)) continue;
    if (e.temp && !e.unknown) continue;
    if (e.unknown) return 'the value of ' + e.unknown + ' is not known, so this pattern could match anything. Write the full path.';
    const matches = P.glob(P.absolutePattern(e.text, ctx.cwd), 20000, c.mode !== 'bash');
    if (!matches) return uncertain(t,ctx);
    const files = matches.filter((f) => {
      const b = path.basename(f);
      return !P.isFolder(f) && !JUNK.test(b) && (!inc.length || inc.some(re => re.test(b))) && !exc.some(re => re.test(b));
    });
    const why = judgeFiles(files, e.text, ctx);
    if (why) return why;
  }
  return null;
}

// Files a compiler, an editor or a running program makes again.
const JUNK = /\.(o|obj|py[co]|class|tmp|swp|log)$/i;

// One question to git per folder, however many files.
function judgeFiles(files, pattern, ctx) {
  const show = '"' + pattern + '"', folders = new Map();
  for (const f of files) { const d = path.dirname(f); if (folders.has(d)) folders.get(d).push(path.basename(f)); else folders.set(d, [path.basename(f)]); }
  for (const [d, names] of folders) {
    if (d.split(path.sep).includes('.git')) {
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
    const dirty = new Set(entries(out).map((x) => P.fold(path.join(top, x.file.replace(/\/$/, '')))));
    let whole = false; // this folder, or one above it, is untracked or ignored as a whole
    for (let u = here; !whole && u.length > top.length && path.dirname(u) !== u; u = path.dirname(u)) whole = dirty.has(u);
    const lost = whole ? names : names.filter((x) => dirty.has(P.fold(path.join(here, x))));
    if (lost.length) return show + ' matches ' + list(lost) + ' that git cannot restore. Commit or copy that first.';
  }
  return null;
}

const temps = () => (P.WIN ? [os.tmpdir()] : [os.tmpdir(), '/tmp', '/var/tmp']);

function target(word, ctx, dots) {
  const e = P.pattern(word, ctx.vars, ctx.cwd);
  if (dots) e.text=e.text.replace(/\\/g,'/');
  if (e.temp && !e.unknown) return null;
  if (e.unknown) return uncertain(word,ctx);
  if (!e.text) return null;
  let p = P.absolutePattern(e.text, ctx.cwd);
  // folder/* means everything in the folder
  while (/^(\*+|\.\*|\.\[!\.\]\*|\{\*,\.\*\})$/.test(path.basename(p))) p = path.dirname(p);
  if (/[*?[]/.test(p)) {
    const matches = P.glob(p,500,dots);
    if (!matches) return uncertain(word,ctx);
    // Bash passes the original word to rm when no expansion matched.
    if (!matches.length && !dots && P.exists(P.literal(p))) return judge(P.literal(p),ctx);
    for (const q of matches) { const why = judge(q, ctx); if (why) return why; }
    return null;
  }
  return judge(P.literal(p), ctx);
}

function judge(p, ctx) {
  const show = '"' + p + '"';
  if (path.parse(p).root === p) return 'this deletes the whole drive ' + show + '.';
  if (P.inside(P.home(), p)) return 'this deletes the home folder ' + show + '.';
  if (P.inside(ctx.start, p) || P.inside(ctx.root, p)) return 'this deletes the project folder itself, ' + show + '.';
  if (p.split(path.sep).includes('.git')) return 'this deletes git history in ' + show + '.';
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
  if (!P.inside(p, ctx.root)) return false;
  return path.relative(P.real(ctx.root), P.real(p)).toLowerCase().split(path.sep).some(s => ctx.rebuildable.has(s));
}

// Files under p that are changed, untracked or ignored. null: git cannot say.
function notInGit(p, ctx) {
  const out = P.git(path.dirname(p), ['--literal-pathspecs','status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=normal', '--', p]);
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
  const {dirs,repo,sub,args} = gitArgs(c.args);
  if (sub==='mv' && !args.includes('-n') && !args.includes('--dry-run')) return envFile({...c,name:'mv',args},ctx);
  if (!/^(reset|restore|switch|checkout|rm|clean|add|stage|update-index|read-tree|stash|push|commit|merge|rebase|cherry-pick|revert|am|apply|checkout-index)$/.test(sub)) return null;
  let cwd = ctx.cwd, unknown = false;
  function expand(x) {
    const v = P.expand(x,ctx.vars,ctx.cwd);
    if (v.unknown) unknown = true;
    return v.text;
  }
  for (const dir of dirs) cwd = P.absolute(expand(dir),cwd);
  const global = repo.map(expand);
  const query = (...a) => P.git(cwd,[...global,...a]);
  const a = args.map(expand);
  const split = a.indexOf('--');
  const opts = new Set(), short = new Set(), words = [], clean = [];
  // Git accepts unambiguous long-option prefixes. Only expand options that
  // can increase the risk. Never infer a dry run from a prefix.
  const destructive = {
    reset: ['hard','merge','mixed','soft','keep'], clean: ['force','exclude','dry-run','no-dry-run'], restore: ['staged','worktree','source','pathspec-from-file'],
    checkout: ['force','pathspec-from-file'], switch: ['force','discard-changes'],
    push: ['force','mirror','delete','repo'], commit: ['all','include','pathspec-from-file'],
    'checkout-index': ['force','all'], 'update-index': ['force-remove','cacheinfo','index-info'],
    merge: ['abort'], rebase: ['abort','skip'], 'cherry-pick': ['abort','skip'],
    revert: ['abort','skip'], am: ['abort','skip'], apply: ['cached','index','3way']
  };
  let forces = 0, resetMode, dryRun=false;

  // Consume option values before looking for switches. In particular -enone
  // is an exclusion, and the n in it does not make clean a dry run.
  for (let i=0; i<a.length && i!==split; i++) {
    const arg = a[i];
    if (arg.startsWith('--')) {
      const raw = arg.split('=')[0];
      const matches = (destructive[sub] || []).filter(x => ('--'+x).startsWith(raw));
      const f = matches.length===1 ? '--'+matches[0] : raw;
      if (sub==='reset' && destructive.reset.includes(f.slice(2))) resetMode=f;
      if (f==='--force') forces++;
      if (f==='--dry-run' || f==='--no-dry-run') dryRun=f==='--dry-run';
      opts.add(f);
      if (/^--(source|exclude|repo|pathspec-from-file|conflict|orphan|upload-pack|receive-pack|message|file|author|date|chmod)$/.test(f)) {
        const val = arg.includes('=') ? arg.slice(raw.length+1) : a[++i];
        if (f==='--exclude' && val) clean.push('--exclude='+val);
      }
    } else if (/^-[^-]/.test(arg)) {
      for (let k=1;k<arg.length;k++) {
        const f = arg[k];
        if (f==='f') forces++;
        if (f==='n') dryRun=true;
        short.add(f);
        if ((sub==='restore' && f==='s') || (sub==='clean' && f==='e') ||
            (sub==='checkout' && /[bB]/.test(f)) || (sub==='switch' && /[cC]/.test(f)) ||
            (sub==='commit' && /[mFCc]/.test(f))) {
          const val = arg.slice(k+1) || a[++i];
          if (sub==='clean' && val) clean.push('--exclude='+val);
          break;
        }
      }
    } else words.push(arg);
  }
  const has = (long,letter) => opts.has('--'+long) || short.has(letter);
  const force = has('force','f') || has('discard-changes');
  const after = split<0 ? [] : a.slice(split+1);
  if (sub==='push' && has('dry-run','n') && !has('no-dry-run')) return null;
  if (sub==='push') {
    const refs = [...words,...after].slice(has('repo') ? 0 : 1);
    if (force || has('mirror') || refs.some(x => x.startsWith('+'))) return 'a forced push can delete other people\'s commits on the server. Use --force-with-lease.';
    if (refs.some(x => /^:(refs\/heads\/)?(main|master)$/.test(x) || (has('delete','d') && /^(refs\/heads\/)?(main|master)$/.test(x)))) return 'this deletes the main branch on the server.';
    return null;
  }
  const unclear = 'git '+sub+' could not be checked. Check the repository and save your work first.';
  if (sub==='stash') {
    if (!/^(drop|clear)$/.test(words[0])) return null;
    const out = query('stash','list','--format=%H');
    if (unknown || out===null) return unclear;
    return out.trim() ? 'git stash '+words[0]+' deletes stashed work.' : null;
  }
  if (sub==='clean' && dryRun) return null;
  if (['rm','add','stage','commit'].includes(sub) && has('dry-run',sub==='commit' ? undefined : 'n') && !has('no-dry-run')) return null;
  if (sub==='clean') {
    // Only construct a dry run. Never replay arbitrary options or config.
    if (unknown) return unclear;
    if (forces>=2) clean.push('-ff');
    for (const f of ['d','x','X']) if (short.has(f)) clean.push('-'+f);
    const out = query('clean','-n',...clean,'--',...words,...after);
    if (out===null) return unclear;
    const lost = out.split('\n').filter(x => x.startsWith('Would remove ')).map(x => x.slice(13))
      .filter(f => !isRebuildable(P.absolute(f,cwd),ctx));
    return lost.length ? 'git clean deletes '+list(lost)+' that git never stored. Commit or move them first.' : null;
  }

  // Which copies can this operation replace? Status X is the index vs HEAD,
  // Y is disk vs index. Index-only changes may replace an older snapshot while the file still exists.
  let index = true, disk = false, paths = split<0 ? words : after;
  const revision = x => x && query('rev-parse','--verify','--quiet','--end-of-options',x+'^{tree}')!==null;
  const indirect = has('pathspec-from-file') || unknown;
  switch (sub) {
    case 'reset':
      if (resetMode==='--soft') return null;
      disk = resetMode==='--hard' || resetMode==='--merge';
      if (disk || resetMode==='--keep') paths = [];
      else if (split<0 && revision(words[0])) paths = words.slice(1);
      break;
    case 'checkout':
    case 'switch':
      // A lone name can select the previous branch or a remote branch
      // without resolving to a local tree. Only -- makes the path explicit.
      if (force && (sub==='switch' || (!after.length && words.length<=1))) {
        disk = true; paths = []; break;
      }
      if (sub==='switch' || has('orphan') || short.has('b') || short.has('B')) {
        if (!has('merge','m')) return null;
        paths = [];
        break;
      }
      index = split>=0 ? words.length>0 : !!revision(words[0]);
      if (index && split<0) paths = words.slice(1);
      if (!paths.length && !indirect && !has('patch','p')) {
        if (!has('merge','m')) return null;
        index = true;
      } else disk = true;
      break;
    case 'restore':
      index = has('staged','S');
      disk = !index || has('worktree','W');
      break;
    case 'rm':
      disk = !has('cached');
      paths = [...words,...after];
      break;
    case 'add':
    case 'stage':
      if (has('refresh')) return null;
      paths = [...words,...after];
      break;
    case 'commit':
      if (!has('all','a') && !has('include','i') && !paths.length && !indirect) return null;
      if (has('all','a')) paths = [];
      break;
    case 'update-index':
      if ((has('refresh') || has('really-refresh')) && !words.length && !after.length && !has('stdin') && !has('index-info') && !has('cacheinfo')) return null;
      if (has('cacheinfo') || has('stdin') || has('index-info')) paths = [];
      break;
    case 'apply':
      if (has('check') || !(has('index') || has('cached') || has('3way','3'))) return null;
      paths = [];
      break;
    case 'merge':
    case 'cherry-pick':
    case 'revert':
    case 'am':
    case 'rebase':
      if (!has('abort') && !has('skip')) return null;
      disk = true; paths = [];
      break;
    case 'checkout-index':
      if (!force || has('prefix') || has('temp')) return null;
      index = false; disk = true;
      if (has('all','a') || has('stdin')) paths = [];
      break;
    case 'read-tree':
      if (has('dry-run','n') || has('index-output')) return null;
      disk = short.has('u'); paths = [];
      break;
  }
  if (indirect) paths = [];
  const status = (...files) => query('status','--porcelain','-z','--no-renames','--untracked-files=no','--',...files);
  const out = status(...paths) ?? (paths.length ? status() : null);
  if (out===null || (unknown && (dirs.length || repo.length))) return unclear;
  let root;
  const lost = entries(out).filter(({code,file}) => {
    const [x,y] = code;
    if (code.includes('U') || code==='AA' || code==='DD') {
      // An unresolved conflict is the normal starting point for an abort.
      return disk && !has('abort') && !has('skip');
    }
    const staged = x!==' ' && x!=='D';
    if (index && staged && (disk || y==='D')) return true;
    if (!disk) return false;
    if (x==='D') {
      root ??= query('rev-parse','--show-toplevel');
      return !root || P.exists(path.join(root.trim(),file));
    }
    // --merge carries unstaged edits forward or refuses the reset itself.
    if (sub==='reset' && resetMode==='--merge') return false;
    return y!=='D' && y!==' ';
  });
  if (lost.length) return 'git '+sub+' throws away uncommitted changes in '+list(lost.map(x=>x.file))+'. Commit or copy first.';
  return null;
}

// Evaluate each destructive action against the predicates preceding it.
// An alternative or negation makes a name unreliable as a restriction.
function findRule(c,ctx,piped=false) {
  const a=c.args, starts=[], names=[];
  let i=0, follow=false, insensitive=false, complex=a.some(x=>/^(?:!|-not|-o|-or|,)$/.test(x));
  while (/^-(?:[HLP]+|O\d+|-)$/.test(a[i])) {
    if (/^-[HLP]+$/.test(a[i])) follow=a[i].at(-1)!=='P';
    i++;
  }
  while (i<a.length && !/^[-(!]/.test(a[i])) {
    if (!braces(c.patterns[i++],starts)) { starts.push('\u0002?\u0003'); break; }
  }
  if (!starts.length) starts.push('.');
  function checkRoots(recursive) {
    const name=!complex && names.length===1 ? names[0] : null;
    if (name && !recursive && JUNK.test(name)) return null;
    for (const word of starts) {
      const e=P.pattern(word,ctx.vars,ctx.cwd);
      const p=P.absolutePattern(e.text, ctx.cwd);
      const roots=e.unknown ? null : /[*?[]/.test(p) ? P.glob(p) : [P.literal(p)];
      if (!roots) {
        const why=uncertain(word,ctx);
        if (why) return why;
        continue;
      }
      for (const root of roots) {
        const why=name || follow ? walkFind(root,name,recursive,follow,ctx,insensitive) : judge(root,ctx);
        if (why) return why;
      }
    }
    return null;
  }
  while (i<a.length) {
    const flag=a[i++];
    if (flag==='-name' || flag==='-iname') {
      const v=P.expand(a[i++] || '',ctx.vars,ctx.cwd);
      if (flag==='-iname') insensitive=true;
      if (v.unknown) complex=true;
      else names.push(v.text);
    } else if (flag==='-delete') {
      const why=checkRoots(false);
      if (why) return why;
    } else if (/^-(exec|execdir|ok|okdir)$/.test(flag)) {
      const first=i;
      while (i<a.length && a[i]!==';' && a[i]!=='+') i++;
      const argv=a.slice(first,i++);
      for (const action of actionCommands(argv,c.patterns.slice(first,first+argv.length))) {
        if (action.name!=='rm') continue;
        const recursive=action.args.some(x=>/^(-[a-z]*r|--recursive)/i.test(x));
        const positional=argv.some(x=>x.includes('{}'));
        for (const word of action.patterns) {
          if (word.startsWith('-')) continue;
          const supplied=word.includes('{}') || (positional && /[\u0002\ue002][@*\d]\u0003/.test(word));
          const why=supplied ? checkRoots(recursive) : target(word,ctx);
          if (why) return why;
        }
      }
    }
  }
  return piped ? checkRoots(true) : null;
}

function walkFind(root,name,recursive,follow,ctx,insensitive=false) {
  const fs=require('fs'), seen=new Set(), files=[], todo=[root];
  const pattern=name && P.globRe(name);
  const match=pattern && insensitive ? new RegExp(pattern.source,'is') : pattern;
  let count=0;
  while (todo.length) {
    const f=todo.pop();
    if (++count>20000) return uncertain(root+'/*',ctx);
    let st;
    try { st=follow ? fs.statSync(f) : fs.lstatSync(f); }
    catch (err) { if (err.code==='ENOENT') continue; return uncertain(root+'/*',ctx); }
    const dir=st.isDirectory(), b=path.basename(f);
    if (!match || match.test(b)) {
      if (dir && recursive) {
        const why=judge(f,ctx);
        if (why) return why;
      }
      if (!dir && !JUNK.test(b)) files.push(f);
    }
    if (!dir || (!follow && isRebuildable(f,ctx))) continue;
    if (follow) {
      const key=P.key(f);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    try {
      for (const n of fs.readdirSync(f)) {
        if (n==='.git') {
          if (!match || match.test(n)) return 'this can delete git history in "'+f+'".';
          continue;
        }
        todo.push(path.join(f,n));
      }
    } catch { return uncertain(root+'/*',ctx); }
  }
  return judgeFiles(files,P.literal(name || root),ctx);
}

module.exports = { check };

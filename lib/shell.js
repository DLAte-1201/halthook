'use strict';
// A small reader for shell command lines. It finds the commands a line would run,
// with quotes, heredocs, $(...), pipes and wrappers such as sudo or bash -c.
// It never runs anything.

const V = '\u0002'; // start of an unexpanded variable
const W = '\u0003'; // end of it
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'try']);

// Bash $'...' produces a literal word. Decode adjacent byte escapes together.
function ansi(text) {
  const escapes = {a:'\x07',b:'\b',e:'\x1b',E:'\x1b',f:'\f',n:'\n',r:'\r',t:'\t',v:'\v'};
  return text.replace(/(?:\\(?:x[\da-fA-F]{1,2}|[0-7]{1,3}))+|\\(?:u[\da-fA-F]{1,4}|U[\da-fA-F]{1,8}|.)/gs, s=>{
    const c=s[1];
    if (c==='x' && s.length>2 || /[0-7]/.test(c)) {
      const bytes=s.slice(1).split('\\').map(x=>x[0]==='x'?parseInt(x.slice(1),16):parseInt(x,8));
      return Buffer.from(bytes).toString('utf8');
    }
    if ((c==='u' || c==='U') && s.length>2) {
      const cp=parseInt(s.slice(2),16);
      if (cp<=0x10ffff) return String.fromCodePoint(cp);
    }
    return escapes[c] ?? (/['"\\?]/.test(c) ? c : s);
  }).split('\0',1)[0];
}

// mode: 'bash' | 'ps' | 'cmd'
function split(src, mode) {
  const ps = mode === 'ps';
  const cmd = mode === 'cmd';
  const esc = cmd ? '^' : ps ? '`' : '\\';
  const cmds = [];
  const subs = [];
  let words = [], patterns = [], continued = [], pattern = '', redirs = [], cur = null, pendingDocs = [], pipe = false;

  // Keep a second spelling for Bash filename expansion, with quoted globs masked.
  let quoted = false;
  const mask = ch => String.fromCharCode(ch.charCodeAt(0)+0xe000);
  const add = (s, literal = false) => {
    cur = (cur === null ? '' : cur) + s;
    if (cmd) pattern += s.replace(/\[/g,mask);
    else if (ps) pattern += literal ? s.replace(/[*?[]/g,mask) : s;
    else pattern += literal || quoted ? s.replace(/[*?[{}\u0002]/g,mask) : s;
  };
  const endWord = () => {
    if (cur === null) return;
    const last = redirs[redirs.length - 1];
    if (last && last.target === null) last.target = cur; else { words.push(cur); patterns.push(pattern); }
    pattern = '';
    cur = null;
  };
  const endCmd = (nextPipe) => {
    endWord();
    if (ps) {
      for (let j=1; j<words.length; j++) {
        const m = /^(-(p(?:a(?:t(?:h)?)?)?|literalpath|filter|include|exclude|destination|filepath)):(.+)$/i.exec(words[j]);
        if (!m) continue;
        const flag = /^-p/i.test(m[1]) ? '-Path' : m[1];
        words.splice(j,1,flag,m[3]);
        patterns.splice(j,1,flag,patterns[j].slice(m[1].length+1));
        continued.length = Math.max(continued.length,j+1);
        continued.splice(j,0,false);
        j++;
      }
    }
    const c = { words, patterns, continued, redirs, piped: pipe, docs: [] };
    if (words.length || redirs.length) cmds.push(c);
    pendingDocs.forEach((d) => { if (!d.cmd) d.cmd = c; });
    words = []; patterns = []; continued = []; redirs = []; pipe = !!nextPipe;
  };
  // text up to the matching close bracket, starting just after the open one
  const nested = (i) => {
    let depth = 1, q = null, j = i;
    for (; j < src.length; j++) {
      const c = src[j];
      if (q) { if (c === esc && q === '"') j++; else if (c === q) q = null; continue; }
      if (c === esc) { j++; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    return j;
  };
  const dollar = (i) => { // src[i] === '$'; returns the index of the last character used
    if (src[i + 1] === '(') {
      if (src[i + 2] === '(' && !ps) { const e = nested(i + 2); add(V + '((' + W); return e; }
      const e = nested(i + 2);
      const body = src.slice(i + 2, e);
      subs.push(body);
      add(V + '(' + body.trim() + W);
      return e;
    }
    const rest = src.slice(i + 1);
    let m = /^\{(?:env:)?([A-Za-z_]\w*)([^}]*)\}/i.exec(rest);
    if (m) { add(V + (ps ? m[1].toUpperCase() : m[1]) + (/^(?:%\/|:?-[\w.:/-]*)$/.test(m[2]) ? m[2] : m[2] ? '?' : '') + W); return i + m[0].length; }
    m = /^(?:env:)?([A-Za-z_]\w*)/i.exec(rest);
    if (m) { add(V + (ps ? m[1].toUpperCase() : m[1]) + W); return i + m[0].length; }
    if (/^[@*#?\d$!-]/.test(rest)) { add(V + rest[0] + W); return i + 1; }
    add('$');
    return i;
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === esc) {
      const n = src[i + 1];
      if (n === '\r' && src[i + 2] === '\n') { i += 2; continue; }
      if (n === '\n') { i++; continue; }
      if (n !== undefined) { add(n, true); i++; }
      continue;
    }
    if (mode==='bash' && c==='$' && src[i+1]==="'") {
      let e=i+2;
      while (e<src.length && src[e]!=="'") e+=src[e]==='\\'?2:1;
      add(ansi(src.slice(i+2,e)),true);
      i=e;
      continue;
    }
    if (c === "'" && !cmd) {
      let e = src.indexOf("'", i + 1);
      while (ps && e>=0 && src[e+1]==="'") {
        add(src.slice(i+1,e+1));
        i=e+1;
        e=src.indexOf("'",i+1);
      }
      if (e < 0) e = src.length;
      add(src.slice(i + 1, e), !ps); i = e; continue;
    }
    if (c === '"') {
      quoted = true; add('');
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === esc && (ps || /["\\$`\n]/.test(src[i + 1] || ''))) { i++; add(src[i] || '',true); }
        else if (src[i] === '$') i = dollar(i);
        else if (src[i] === '`' && !ps) i = backtick(i);
        else add(src[i]);
      }
      quoted = false;
      continue;
    }
    if (c === '$') { i = dollar(i); continue; }
    if (c === '`' && !ps) { i = backtick(i); continue; }
    if (c === '#' && cur === null) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (c === '\n') {
      endCmd(false);
      if (pendingDocs.length) i = readDocs(i);
      continue;
    }
    if (ps && c==='=' && /^\u0002\w+\u0003$/.test(cur) && !words.length) {
      endWord(); add('='); endWord(); continue;
    }
    if (/\s/.test(c)) { endWord(); continue; }
    if (c === ';' || c === '(' || c === ')' || (ps && (c === '{' || c === '}'))) { endCmd(false); continue; }
    if (c === '|') { const two = src[i + 1] === '|'; if (two || src[i + 1] === '&') i++; endCmd(!two); continue; }
    if (c === '&') {
      if (src[i + 1] === '>') { endWord(); i++; const append = src[i+1] === '>'; if (append) i++; redirs.push({ op: append ? '>>' : '>', target: null }); continue; }
      if (src[i - 1] === '>' || src[i - 1] === '<') { add('&'); continue; }
      if (src[i + 1] === '&') i++;
      else if (ps && cur === null && !words.length) continue; // call operator
      endCmd(false); continue;
    }
    if (c === '<' || c === '>') {
      const fd = cur !== null && /^\d$/.test(cur);
      if (fd) { cur = null; pattern = ''; }
      endWord();
      if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<' && !ps) {
        const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|<>()]+))/.exec(src.slice(i));
        if (m) { pendingDocs.push({ dash: !!m[1], end: m[2] || m[3] || m[4] || '', cmd: null }); i += m[0].length - 1; continue; }
      }
      let op = c;
      // Bash >& file redirects both streams. Keep descriptor copies like 2>&1 separate.
      if (mode==='bash' && !fd && c==='>' && src[i+1]==='&' && !/^\s*(?:\d+|-)(?:\s|$|[;|&])/.test(src.slice(i+2))) i++;
      if (!ps && c === '>' && src[i + 1] === '|') i++;
      while (src[i + 1] === c) { op += c; i++; }
      if (src[i + 1] === '(') { const e = nested(i + 2); subs.push(src.slice(i + 2, e)); i = e; add(V + '(' + W); continue; }
      redirs.push({ op, target: null });
      continue;
    }
    if (ps && c === ',') { endWord(); continued[words.length] = true; continue; }
    add(c);
  }
  endCmd(false);
  return { cmds, subs };

  function backtick(i) {
    let e = src.indexOf('`', i + 1);
    if (e < 0) e = src.length;
    const body = src.slice(i + 1, e);
    subs.push(body);
    add(V + '(' + body.trim() + W);
    return e;
  }
  function readDocs(i) { // i is at a newline; returns the index of the last character used
    for (const d of pendingDocs) {
      const lines = [];
      while (i < src.length) {
        let e = src.indexOf('\n', i + 1);
        if (e < 0) e = src.length;
        const line = src.slice(i + 1, e).replace(/\r$/, '');
        i = e;
        if ((d.dash ? line.replace(/^\t+/, '') : line) === d.end) break;
        lines.push(line);
      }
      if (d.cmd) d.cmd.docs.push(lines.join('\n'));
    }
    pendingDocs = [];
    return i;
  }
}

function base(word) {
  return String(word || '').replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
}

// Flat list of the commands a line runs: { name, args, redirs, docs, piped, mode, prev, assign }
function commands(src, mode, depth, parsed) {
  depth = depth || 0;
  const out = [];
  if (depth > 5) return out;
  const { cmds, subs } = parsed || split(String(src || ''), mode);
  for (const s of subs) out.push(...commands(s, mode, depth + 1));
  let prev = null;
  for (const c of cmds) {
    let w = c.words.slice();
    const assign = [];
    let viaXargs = false, placeholder;
    for (let go = true; go && w.length;) {
      go = false;
      const m = mode === 'bash' && /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w[0]);
      if (m) { assign.push([m[1], m[2]]); w.shift(); go = true; continue; }
      if (mode==='cmd' && /^@/.test(w[0])) { w[0]=w[0].slice(1); if (!w[0]) w.shift(); go = true; continue; }
      if (mode==='cmd' && /^if$/i.test(w[0])) {
        let i=1;
        while (/^(\/i|not)$/i.test(w[i]||'')) i++;
        i+=/^(exist|defined|errorlevel|cmdextversion)$/i.test(w[i]||'') ? 2 : /==/.test(w[i]||'') ? 1 : 3;
        if (w.length>i) { w=w.slice(i); go = true; continue; }
      }
      if (KEYWORDS.has(w[0])) { w.shift(); go = true; continue; }
      const n = base(w[0]);
      if (['sudo', 'doas', 'nohup', 'command', 'exec', 'nice', 'env', 'stdbuf', 'timeout', 'busybox', 'winpty'].includes(n) && w.length > 1) {
        w.shift();
        while (w.length && (/^-/.test(w[0]) || (n === 'timeout' && /^[\d.]+[smhd]?$/.test(w[0])))) {
          const f = w.shift();
          if ((n === 'sudo' && /^-[ughpCT]$/.test(f)) || (n === 'nice' && f === '-n') || (n === 'env' && f === '-u') || (n === 'timeout' && /^-[ks]$/.test(f))) w.shift();
        }
        go = true;
      } else if (n === 'xargs') {
        w.shift();
        while (w.length && /^-/.test(w[0])) {
          const opt=w.shift();
          if (opt==='--') break;
          const replace=/^(?:-[0rtpx]*([Ii])|--replace=?)(.*)$/.exec(opt);
          if (replace) placeholder=replace[2] || (replace[1]==='I' ? w.shift() : '{}');
          else if (/^(-[0rtpx]*[nPLdEs]|--(max-args|max-procs|max-lines|delimiter|max-chars))$/.test(opt)) w.shift();
        }
        viaXargs = true; go = w.length > 0;
      }
    }
    const offset = c.words.length - w.length + 1;
    const cmd = { first: w[0] || '', name: base(w[0]), args: w.slice(1), patterns: c.patterns.slice(offset), continued: c.continued.slice(offset), redirs: c.redirs, docs: c.docs, piped: c.piped, viaXargs, placeholder, mode, prev: c.piped ? prev : null, assign };
    if (mode==='bash' && /^(export|local|declare|readonly|typeset)$/.test(cmd.name)) {
      for (const word of cmd.args) {
        const m=/^([A-Za-z_]\w*)=([\s\S]*)$/.exec(word);
        if (m) assign.push([m[1],m[2]]);
      }
    }
    if (mode==='ps' && cmd.args[0]==='=' && /^\u0002\w+\u0003$/.test(cmd.first)) {
      const expr=cmd.args.slice(1);
      const simple=expr.length%2 && expr.every((x,i)=>!(i%2) || x==='+');
      assign.push([cmd.first.slice(1,-1),simple ? expr.filter((x,i)=>!(i%2)).join('') : V+'?'+W]);
      cmd.name='';
    }
    prev = cmd;
    const inner = innerScript(cmd);
    if (inner) {
      const scoped=cmd.name!=='eval';
      out.push({...cmd, name:'', args:[], enter:scoped}, ...commands(inner.src, inner.mode, depth + 1));
      if (scoped) out.push({leave:true});
    }
    else out.push(cmd);
  }
  return out;
}

// The script inside bash -c '...', cmd /c ..., powershell -Command ..., eval ..., bash <<EOF
function innerScript(c) {
  const a = c.args;
  if (SHELLS.has(c.name)) {
    const i = a.findIndex((x) => /^-[a-z]*c$/.test(x));
    if (i >= 0 && a[i + 1] !== undefined) return { src: raw(a[i + 1]), mode: 'bash' };
    if (c.docs.length) return { src: c.docs.join('\n'), mode: 'bash' };
  }
  if (c.name === 'eval') return { src: a.map(raw).join(' '), mode: c.mode };
  if (c.name === 'cmd') {
    const i = a.findIndex((x) => /^\/{1,2}[ck]$/i.test(x));
    if (i >= 0) return { src: a.length - i === 2 ? raw(a[i + 1]) : a.slice(i + 1).map(requote).join(' '), mode: 'cmd' };
  }
  if (c.name === 'powershell' || c.name === 'pwsh') {
    const i = a.findIndex((x) => /^-c(ommand)?$/i.test(x));
    if (i >= 0) return { src: a.length - i === 2 ? raw(a[i + 1]) : a.slice(i + 1).map(requote).join(' '), mode: 'ps' };
  }
  return null;
}
// back to source text, so the inner reader sees $NAME again
function raw(s) { return s.replace(/\u0002\(([^\u0003]*)\u0003/g, '$($1)').replace(/\u0002(\w+)\??\u0003/g, '$${$1}').replace(/[\u0002\u0003]/g, ''); }
function requote(s) { const r = raw(s); return /\s/.test(r) ? '"' + r + '"' : r; }

// Git options before the subcommand have their own argument grammar.
function gitArgs(args) {
  const rest = args.slice(), dirs = [], repo = [];
  while (rest.length && /^-/.test(rest[0])) {
    const f = rest.shift();
    if (f.startsWith('-C')) dirs.push(f.slice(2) || rest.shift() || '');
    else if (/^--(git-dir|work-tree)(=|$)/.test(f)) repo.push(f.includes('=') ? f : f+'='+(rest.shift() || ''));
    else if (f === '-c' || f === '--config-env' || f === '--namespace') rest.shift();
  }
  return {dirs, repo, sub: rest.shift(), args: rest};
}

// find passes an argv directly. Preserve its quoting and reuse wrapper parsing.
function actionCommands(words,patterns) {
  const cmd={words, patterns, continued:[], redirs:[], docs:[], piped:false};
  return commands('', 'bash', 0, {cmds:[cmd], subs:[]});
}

function copyPaths(args) {
  const dest=args.findIndex(x=>/^-destination$/i.test(x));
  const plain=args.filter((x,i)=>!x.startsWith('-') && !(dest>=0 && i===dest+1));
  if (dest>=0 && args[dest+1]) plain.push(args[dest+1]);
  return plain;
}

module.exports = { actionCommands, copyPaths, gitArgs, commands, split, base, V, W };

'use strict';
// A small reader for shell command lines. It finds the commands a line would run,
// with quotes, heredocs, $(...), pipes and wrappers such as sudo or bash -c.
// It never runs anything.

const V = '\u0002'; // start of an unexpanded variable
const W = '\u0003'; // end of it
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'try']);

// mode: 'bash' | 'ps' (PowerShell; also used for cmd /c, where \ is not an escape)
function split(src, mode) {
  const ps = mode === 'ps';
  const esc = ps ? '`' : '\\';
  const cmds = [];
  const subs = [];
  let words = [], patterns = [], continued = [], pattern = '', redirs = [], cur = null, pendingDocs = [], pipe = false;

  // Keep a second spelling for Bash filename expansion, with quoted globs masked.
  let quoted = false;
  const add = (s, literal = false) => {
    cur = (cur === null ? '' : cur) + s;
    pattern += !ps && (literal || quoted) ? s.replace(/[*?[\u0002]/g, ch => String.fromCharCode(ch.charCodeAt(0)+0xe000)) : s;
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
    if (m) { add(V + m[1] + (/^(?:%\/|:-[\w./-]*)$/.test(m[2]) ? m[2] : m[2] ? '?' : '') + W); return i + m[0].length; }
    m = /^(?:env:)?([A-Za-z_]\w*)/i.exec(rest);
    if (m) { add(V + m[1] + W); return i + m[0].length; }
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
    if (c === "'") {
      let e = src.indexOf("'", i + 1);
      if (e < 0) e = src.length;
      add(src.slice(i + 1, e), true); i = e; continue;
    }
    if (c === '"') {
      quoted = true; add('');
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === esc && (ps || /["\\$`\n]/.test(src[i + 1] || ''))) { i++; add(src[i] || ''); }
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
    if (/\s/.test(c)) { endWord(); continue; }
    if (c === ';' || c === '(' || c === ')' || (ps && (c === '{' || c === '}'))) { endCmd(false); continue; }
    if (c === '|') { const two = src[i + 1] === '|'; if (two || src[i + 1] === '&') i++; endCmd(!two); continue; }
    if (c === '&') {
      if (src[i + 1] === '>') { endWord(); i++; if (src[i + 1] === '>') i++; redirs.push({ op: '>', target: null }); continue; }
      if (src[i - 1] === '>' || src[i - 1] === '<') { add('&'); continue; }
      if (src[i + 1] === '&') i++;
      else if (ps && cur === null && !words.length) continue; // call operator
      endCmd(false); continue;
    }
    if (c === '<' || c === '>') {
      if (cur !== null && /^\d$/.test(cur)) cur = null;
      endWord();
      if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<' && !ps) {
        const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|<>()]+))/.exec(src.slice(i));
        if (m) { pendingDocs.push({ dash: !!m[1], end: m[2] || m[3] || m[4] || '', cmd: null }); i += m[0].length - 1; continue; }
      }
      let op = c;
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
function commands(src, mode, depth) {
  depth = depth || 0;
  const out = [];
  if (depth > 5) return out;
  const { cmds, subs } = split(String(src || ''), mode);
  for (const s of subs) out.push(...commands(s, mode, depth + 1));
  let prev = null;
  for (const c of cmds) {
    let w = c.words.slice();
    const assign = [];
    let viaXargs = false;
    for (let go = true; go && w.length;) {
      go = false;
      const m = mode === 'bash' && /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w[0]);
      if (m) { assign.push([m[1], m[2]]); w.shift(); go = true; continue; }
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
        while (w.length && /^-/.test(w[0])) { if (/^-[InPLdEs]$/.test(w[0])) w.shift(); w.shift(); }
        viaXargs = true; go = w.length > 0;
      }
    }
    const offset = c.words.length - w.length + 1;
    const cmd = { first: w[0] || '', name: base(w[0]), args: w.slice(1), patterns: c.patterns.slice(offset), continued: c.continued.slice(offset), redirs: c.redirs, docs: c.docs, piped: c.piped, viaXargs, mode, prev: c.piped ? prev : null, assign };
    prev = cmd;
    const inner = innerScript(cmd);
    if (inner) out.push(...commands(inner.src, inner.mode, depth + 1));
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
    if (i >= 0) return { src: a.length - i === 2 ? raw(a[i + 1]) : a.slice(i + 1).map(requote).join(' '), mode: 'ps' };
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

module.exports = { gitArgs, commands, split, base, V, W };

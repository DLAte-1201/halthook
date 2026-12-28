'use strict';
// secrets: keep passwords, tokens and private keys out of the conversation.
const { commands, gitArgs, copyPaths } = require('./shell');
const P = require('./paths');
const { isSecret, secretIn, named } = require('./secret-names');

// Commands that touch a file without showing what is in it.
const QUIET = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'touch', 'rm', 'del', 'mkdir', 'chmod', 'chown', 'icacls', 'source', '.',
  'find', 'file', 'wc', 'du', 'realpath', 'readlink', 'basename', 'dirname', 'cd', 'echo', 'printf', 'write-output', 'write-host',
  'docker', 'docker-compose', 'podman', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'node', 'deno', 'python', 'python3', 'py', 'ruby', 'php', 'uv',
  'dotenv', 'direnv', 'make', 'ssh', 'ssh-add', 'ssh-keygen', 'ansible-playbook', 'test-path', 'new-item', 'remove-item', 'get-item',
  'get-childitem', 'gci', 'set-content', 'clear-content', 'add-content', 'out-file', 'code', 'export', 'which', 'for']);
const CODE = new Set(['node', 'deno', 'bun', 'python', 'python3', 'py', 'ruby', 'php', 'perl']);

function reason(file) {
  return 'halthook secrets: ' + file + ' holds secrets, and reading it puts them into this conversation. ' +
    'Work without the values. To see only the names in an env file, run: grep -oE "^[A-Za-z_][A-Za-z0-9_]*=" ' + (/\.env/.test(file) ? file : '.env') +
    '. If a value is needed, ask the user.';
}

function check(input, cfg) {
  const t = input.tool_name, a = input.tool_input || {};
  if (t === 'Read' || t === 'NotebookRead') return isSecret(a.file_path, cfg) ? reason(a.file_path) : null;
  if (t === 'Grep') {
    if (a.output_mode !== 'content') return null; // file names or counts only
    if (isSecret(a.path, cfg)) return reason(a.path);
    return a.glob && String(a.glob).split(/[\s,]+/).some((g) => isSecret(g, cfg)) ? reason(a.glob) : null;
  }
  if (t !== 'Bash' && t !== 'PowerShell') return null;
  let loaded = null;
  let vars = Object.create(null);
  const stack=[], cwd = input.cwd || process.cwd();
  const resolve = x => {
    const v = P.expand(x,vars,cwd);
    return v.unknown ? x : v.text;
  };
  for (const c of commands(String(a.command || ''), t === 'PowerShell' ? 'ps' : 'bash')) {
    if (c.leave) { vars=stack.pop(); continue; }
    if (c.enter) { stack.push(vars); vars=Object.assign(Object.create(null),vars); }
    for (const [key,value] of c.assign) vars[key] = P.expand(value,vars,cwd);
    c.args = c.args.map(resolve);
    for (const r of c.redirs) if (r.target) r.target = resolve(r.target);
    if (c.name === 'source' || c.name === '.') loaded = loaded || c.args.find((x) => secretIn(x, cfg));
    if (loaded && ((/^(env|printenv|set|declare)$/.test(c.name) && !c.args.length) || (c.name === 'export' && c.args[0] === '-p') || (c.name === 'printenv'))) return reason(loaded);
    const f = one(c, cfg);
    if (f) return reason(f);
  }
  return null;
}

const SEARCH = /^[ef]?grep$|^rg$/;
// Parse option arguments before deciding which operands are file names.
function searchArgs(args,rg) {
  const paths = [], operands = [], patterns = [];
  let options=true, quiet=false, only=false, explicit=false;
  for (let i=0;i<args.length;i++) {
    const a=args[i];
    if (!options || !a.startsWith('-') || a==='-') { operands.push(a); continue; }
    if (a==='--') { options=false; continue; }
    const long=a.startsWith('--');
    const flags=long ? [a.slice(2).split('=')[0]] : a.slice(1);
    for (let j=0;j<flags.length;j++) {
      const f=flags[j];
      if (/^(q|l|c|quiet|count|files-with-matches|files-without-match)$/.test(f) || (!rg && f==='L')) quiet=true;
      if (/^(o|only-matching)$/.test(f)) only=true;
      if (!/^(e|f|regexp|file|A|B|C|m|after-context|before-context|context|max-count|include|exclude|exclude-dir)$/.test(f) &&
          !(rg && /^(g|glob|iglob|t|T|type|type-not|r|replace|M|max-columns|color|colors|d|max-depth|maxdepth|j|threads|sort|sortr|E|encoding|engine|max-filesize|type-add)$/.test(f))) continue;
      const value = long ? (a.includes('=') ? a.slice(a.indexOf('=')+1) : args[++i]) : a.slice(j+2) || args[++i];
      if (/^(e|regexp)$/.test(f)) { explicit=true; patterns.push(value); }
      if (/^(f|file)$/.test(f)) explicit=true;
      if (value && /^(f|file|g|glob|iglob|include)$/.test(f)) paths.push(value);
      break;
    }
  }
  if (!explicit) patterns.push(operands.shift());
  if (only && patterns.length===1 && /^\^\[A-Za-z_\]\[[\w-]+\]\*=$/.test(patterns[0])) quiet=true;
  return {paths:paths.concat(operands),quiet};
}

function one(c, cfg) {
  const n = c.name, a = c.args;
  const find = (words) => { for (const w of words) { const s = secretIn(w, cfg); if (s) return s; } return null; };
  if (CODE.has(n)) { // code on the command line or in a heredoc
    const scripts=[...c.docs];
    for (let i=0;i<a.length;i++) {
      const m=/^(?:-pe$|-[a-zA-Z]*?[cep]|--(?:eval|print)=?|eval$)(.*)$/.exec(a[i]);
      if (m) scripts.push(m[1] || a[++i] || '');
    }
    for (const code of scripts) {
      const m = named(code,cfg);
      if (m) return m;
    }
  }
  if (!(n === 'source' || n === '.' || n === 'docker')) {
    const s = find(c.redirs.filter((r) => r.op === '<' && r.target).map((r) => r.target));
    if (s && (CODE.has(n) || !QUIET.has(n))) return s;
  }
  if (n === 'find') {
    const runs = a.flatMap((x, i) => /^-(exec|execdir)$/.test(x) ? [i] : []);
    if (!runs.length || a.includes('rm')) return null;
    const tool = (a[runs[0]+1] || '').split(/[\/]/).pop();
    if (runs.length > 1 || !SEARCH.test(tool)) return find(a);
    const {paths,quiet} = searchArgs(a.slice(runs[0]+2),tool==='rg');
    return quiet ? null : find(a.slice(0,runs[0]).concat(paths));
  }
  if (!n || QUIET.has(n)) return null;
  if (n === 'git') {
    const {sub,args} = gitArgs(a);
    if (!['add', 'show', 'diff', 'blame', 'grep', 'cat-file', 'log', 'stage'].includes(sub)) return null;
    if (sub === 'grep') {
      const {paths,quiet} = searchArgs(args,false);
      return quiet ? null : find(paths);
    }
    if (sub === 'log') return find(args.filter((x, i) => !/^(-[SG]|--grep=)/.test(x) && !/^(-[SG]|--grep)$/.test(args[i-1] || '')));
    return find(args);
  }
  const files = a.filter((x, i) => !/^(-i|--key|--cert|--cacert|--private-key|--env-file|--from-env-file)$/.test(a[i - 1] || '') || (a[i - 1] === '-i' && !['scp', 'sftp', 'rsync'].includes(n)))
    .filter((x) => !/^--(env-file|from-env-file|key|cert)=/.test(x));
  if (['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'ln', 'install'].includes(n)) {
    const plain=copyPaths(files), to=plain.at(-1);
    const s = find(plain.slice(0, -1));
    return s && !isSecret(to, cfg) && !/[\\/]$|^\.\.?$/.test(to) ? s : null; // a copy under a plain name could then be read
  }
  if (SEARCH.test(n)) {
    const {paths,quiet} = searchArgs(a,n==='rg');
    return quiet ? null : find(paths);
  }
  if (n === 'sed' && a.some((x) => /^(-i|--in-place)/.test(x))) return null;
  return find(files);
}

module.exports = { check, isSecret };

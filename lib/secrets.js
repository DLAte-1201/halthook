'use strict';
// secrets: keep passwords, tokens and private keys out of the conversation.
const { commands, gitArgs } = require('./shell');
const P = require('./paths');
const { isSecret, secretIn, named } = require('./secret-names');

// Commands that touch a file without showing what is in it.
const QUIET = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'touch', 'rm', 'del', 'mkdir', 'chmod', 'chown', 'icacls', 'source', '.',
  'find', 'file', 'wc', 'du', 'realpath', 'readlink', 'basename', 'dirname', 'cd', 'echo', 'printf', 'write-output', 'write-host',
  'docker', 'docker-compose', 'podman', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'node', 'deno', 'python', 'python3', 'py', 'ruby', 'php', 'uv',
  'dotenv', 'direnv', 'make', 'ssh', 'ssh-add', 'ssh-keygen', 'ansible-playbook', 'test-path', 'new-item', 'remove-item', 'get-item',
  'get-childitem', 'gci', 'set-content', 'add-content', 'out-file', 'code', 'export', 'which', 'for']);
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
  const vars = Object.create(null), cwd = input.cwd || process.cwd();
  const resolve = x => {
    const v = P.expand(x,vars,cwd);
    return v.unknown ? x : v.text;
  };
  for (const c of commands(String(a.command || ''), t === 'PowerShell' ? 'ps' : 'bash')) {
    for (const [key,value] of c.assign) vars[key] = P.expand(value,vars,cwd);
    const ps = c.mode === 'ps' && /^\u0002(\w+)\u0003$/.exec(c.first);
    if (ps && c.args[0] === '=' && c.args.length===2) vars[ps[1]] = P.expand(c.args[1],vars,cwd);
    c.args = c.args.map(resolve);
    for (const r of c.redirs) if (r.target) r.target = resolve(r.target);
    if (c.name === 'source' || c.name === '.') loaded = loaded || c.args.find((x) => secretIn(x, cfg));
    if (loaded && ((/^(env|printenv|set|declare)$/.test(c.name) && !c.args.length) || (c.name === 'export' && c.args[0] === '-p') || (c.name === 'printenv'))) return reason(loaded);
    const f = one(c, cfg);
    if (f) return reason(f);
  }
  return null;
}

function one(c, cfg) {
  const n = c.name, a = c.args;
  const find = (words) => { for (const w of words) { const s = secretIn(w, cfg); if (s) return s; } return null; };
  if (CODE.has(n)) { // code on the command line or in a heredoc
    const i = a.findIndex((x) => /^(-c|-e|-p|-pe|--eval|--print|eval)$/.test(x));
    const attached = a.filter(x => /^(-[cep].+|--(?:eval|print)=)/.test(x)).map(x => x.replace(/^(-[cep]|--(?:eval|print)=)/,''));
    for (const code of [i >= 0 ? a[i + 1] || '' : '', ...attached, ...c.docs]) {
      const m = named(code,cfg);
      if (m) return m;
    }
  }
  if (!(n === 'source' || n === '.' || n === 'docker')) {
    const s = find(c.redirs.filter((r) => r.op === '<' && r.target).map((r) => r.target));
    if (s && (CODE.has(n) || !QUIET.has(n))) return s;
  }
  if (n === 'find') return a.some((x) => /^-(exec|execdir)$/.test(x)) && !a.includes('rm') ? find(a) : null;
  if (!n || QUIET.has(n)) return null;
  if (n === 'git') {
    const {sub,args} = gitArgs(a);
    if (!['add', 'show', 'diff', 'blame', 'grep', 'cat-file', 'log', 'stage'].includes(sub)) return null;
    return find(args);
  }
  const files = a.filter((x, i) => !/^(-i|--key|--cert|--cacert|--private-key|--env-file|--from-env-file)$/.test(a[i - 1] || '') || (a[i - 1] === '-i' && !['scp', 'sftp', 'rsync'].includes(n)))
    .filter((x) => !/^--(env-file|from-env-file|key|cert)=/.test(x));
  if (['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'ln', 'install'].includes(n)) {
    const dest = files.findIndex(x => /^-destination$/i.test(x));
    const p = files.filter((x,i) => i!==dest+1 || dest<0);
    if (dest>=0 && files[dest+1]) p.push(files[dest+1]);
    const plain = p.filter((x) => !/^-/.test(x)), to = plain[plain.length - 1];
    const s = find(plain.slice(0, -1));
    return s && !isSecret(to, cfg) && !/[\\/]$|^\.\.?$/.test(to) ? s : null; // a copy under a plain name could then be read
  }
  if (/^[ef]?grep$|^rg$/.test(n)) {
    if (a.some((x) => /^(-[a-zA-Z]*[qlLc][a-zA-Z]*|--quiet|--count|--files-with-matches)$/.test(x))) return null;
    if (a.some((x) => /^-[a-zA-Z]*o/.test(x)) && a.some((x) => /^\^\[A-Za-z_\]\[[\w-]+\]\*=$/.test(x))) return null; // names only
    const inc = a.map((x, i) => (/^--(include|glob)=/.test(x) ? x.replace(/^[^=]*=/, '') : /^(-g|--glob|--include)$/.test(a[i - 1] || '') ? x : '')).find((x) => isSecret(x, cfg));
    if (inc) return inc;
    let seen = a.some((x) => /^(-e|-f|--regexp.*|--file.*)$/.test(x));
    return find(files.filter((x) => { if (/^-/.test(x)) return false; if (!seen) { seen = true; return false; } return true; }));
  }
  if (n === 'sed' && a.some((x) => /^(-i|--in-place)/.test(x))) return null;
  return find(files);
}

module.exports = { check, isSecret };

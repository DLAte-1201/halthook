'use strict';
// secrets: keep passwords, tokens and private keys out of the conversation.
const path = require('path');
const { commands, V, W } = require('./shell');

const SAMPLE = /\.(example|sample|template|dist|defaults|schema)$/i;
const KEYFILE = /^(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|.*\.(pem|key|p12|pfx|jks|keystore|ppk)|\.netrc|_netrc|\.pgpass|\.git-credentials|\.htpasswd|credentials\.json|service[-_]?account.*\.json|application_default_credentials\.json|secrets?\.(json|ya?ml|toml))$/i;
const IN_FOLDER = /(^|\/)(\.aws\/(credentials|sso\/.*)|\.docker\/config\.json|\.kube\/config|\.config\/gh\/hosts\.yml|\.ssh\/(?!config$|known_hosts|authorized_keys|.*\.pub$)[^/]+)$/i;
const IN_CODE = /(^|[\s'"`/\\=(@:])(\.env(\.(?!example|sample|template|dist|defaults|schema)[\w-]+)?|id_(rsa|ed25519|ecdsa)|\.aws[\\/]+credentials|\.netrc|\.pgpass|\.git-credentials)(?=$|[\s'"`),;])/i;

// Commands that touch a file without showing what is in it.
const QUIET = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'touch', 'rm', 'del', 'mkdir', 'chmod', 'chown', 'icacls', 'source', '.',
  'find', 'file', 'wc', 'du', 'realpath', 'readlink', 'basename', 'dirname', 'cd', 'echo', 'printf', 'write-output', 'write-host',
  'docker', 'docker-compose', 'podman', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'node', 'deno', 'python', 'python3', 'py', 'ruby', 'php', 'uv',
  'dotenv', 'direnv', 'make', 'ssh', 'ssh-add', 'ssh-keygen', 'ansible-playbook', 'test-path', 'new-item', 'remove-item', 'get-item',
  'get-childitem', 'gci', 'set-content', 'add-content', 'out-file', 'code', 'export', 'which', 'for']);
const CODE = new Set(['node', 'deno', 'bun', 'python', 'python3', 'py', 'ruby', 'php', 'perl']);

function isSecret(p, cfg) {
  const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!s) return false;
  const b = path.posix.basename(s);
  const extra = (cfg && cfg.secretFiles) || [], ok = (cfg && cfg.notSecret) || [];
  if (ok.includes(b) || SAMPLE.test(b)) return false;
  if (extra.includes(b)) return true;
  if (/^\.env(\.|$)/i.test(b) || /^\.envrc$/i.test(b) || KEYFILE.test(b) || IN_FOLDER.test(s)) return !/(^|\/)(ca|cacert|cert|chain|fullchain|public|pub)[\w.-]*\.pem$/i.test(s);
  if (/[*?[{]/.test(b) && b[0] === '.') { // .env*, .e?v
    const re = b.replace(/[.+^$()|\\]/g, '\\$&').replace(/\{([^}]*)\}/g, (_, x) => '(' + x.replace(/,/g, '|') + ')').replace(/\*/g, '.*').replace(/\?/g, '.');
    try { return new RegExp('^' + re + '$', 'i').test('.env') || new RegExp('^' + re + '$', 'i').test('.env.local'); } catch (e) { return false; }
  }
  return false;
}

// A word may carry a path behind a prefix: @.env, file=@.env, --file=.env, HEAD:.env
function secretIn(word, cfg) {
  const w = word.replace(new RegExp(V + '[^' + W + ']*' + W, 'g'), 'X');
  if (/\s/.test(w) && !/[\\/]/.test(w)) return null; // a sentence, not a path
  for (const x of [w, w.replace(/^.*@/, ''), w.replace(/^[^=]*=@?/, ''), w.replace(/^[^:]{2,}:/, ''), w.replace(/^file:\/\//, '')]) if (isSecret(x, cfg)) return x;
  return null;
}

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
  for (const c of commands(String(a.command || ''), t === 'PowerShell' ? 'ps' : 'bash')) {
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
    for (const code of [i >= 0 ? a[i + 1] || '' : '', ...c.docs]) { const m = IN_CODE.exec(code); if (m) return m[2]; }
  }
  if (!(n === 'source' || n === '.' || n === 'docker')) {
    const s = find(c.redirs.filter((r) => r.op === '<' && r.target).map((r) => r.target));
    if (s && !QUIET.has(n)) return s;
  }
  if (n === 'find') return a.some((x) => /^-(exec|execdir)$/.test(x)) && !a.includes('rm') ? find(a) : null;
  if (!n || QUIET.has(n)) return null;
  if (n === 'git') {
    const sub = a.find((x) => !/^-/.test(x));
    if (!['add', 'show', 'diff', 'blame', 'grep', 'cat-file', 'log', 'stage'].includes(sub)) return null;
    return find(a.slice(a.indexOf(sub) + 1));
  }
  const files = a.filter((x, i) => !/^(-i|--key|--cert|--cacert|--private-key|--env-file|--from-env-file|-F)$/.test(a[i - 1] || '') || (/^-F$/.test(a[i - 1]) && n === 'curl') || (a[i - 1] === '-i' && !['scp', 'sftp', 'rsync'].includes(n)))
    .filter((x) => !/^--(env-file|from-env-file|key|cert)=/.test(x));
  if (['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'ln', 'install'].includes(n)) {
    const p = files.filter((x) => !/^-/.test(x)), to = p[p.length - 1];
    const s = find(p.slice(0, -1));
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

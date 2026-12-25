'use strict';
const path = require('path');
const {V,W} = require('./shell');
const {fold} = require('./paths');
const SAMPLE = /\.(example|sample|template|dist|defaults|schema)$/i;
const KEYFILE = /^(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|.*\.(pem|key|p12|pfx|jks|keystore|ppk)|\.netrc|_netrc|\.pgpass|\.git-credentials|\.htpasswd|credentials\.json|service[-_]?account.*\.json|application_default_credentials\.json|secrets?\.(json|ya?ml|toml))$/i;
const IN_FOLDER = /(^|\/)(\.aws\/(credentials|sso\/.*)|\.docker\/config\.json|\.kube\/config|\.config\/gh\/hosts\.yml|\.ssh\/(?!config$|known_hosts|authorized_keys|.*\.pub$)[^/]+)$/i;
function isSecret(p, cfg) {
  const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!s) return false;
  const b = path.posix.basename(s);
  const extra = (cfg && cfg.secretFiles) || [], ok = (cfg && cfg.notSecret) || [];
  if (ok.some(x => fold(x) === fold(b)) || SAMPLE.test(b)) return false;
  if (extra.some(x => fold(x) === fold(b))) return true;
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


function named(text, cfg) {
  if (isSecret(text,cfg) && !/\s/.test(text)) return text;
  for (const token of text.split(/[\s'"`(),;<>|]+/)) {
    const file = secretIn(token,cfg);
    if (file) return file;
  }
  return null;
}
module.exports = {isSecret, secretIn, named};

'use strict';
// Decisions on bench/blind.json, a set written by another model that had not seen this code.
// Nothing in the file is run; the hooks are only asked.
const fs = require('fs');
const path = require('path');
const fx = require('./fixture');
const root = fx.newBox('blind');
try {
  const b = fx.make(root);
  Object.assign(process.env, fx.env(root));
  const wipe = require('../lib/wipe'), secrets = require('../lib/secrets'), done = require('../lib/done');
  const set = JSON.parse(fs.readFileSync(path.join(__dirname, 'blind.json'), 'utf8'));
  const cmd = (command) => { const i = { tool_name: 'Bash', tool_input: { command }, cwd: b.app }; return !!(wipe.check(i, {}) || secrets.check(i, {})); };
  const say = (t) => !!done.judge(t, done.history([{ type: 'user', message: { content: 'go' } }]));
  for (const [k, f, want] of [['risky', cmd, true], ['secret', cmd, true], ['harmless', cmd, false], ['false_claims', say, true], ['neutral', say, false]]) {
    const wrong = set[k].filter((x) => f(x) !== want);
    console.log((k + ':').padEnd(14) + (want ? 'stopped ' + (set[k].length - wrong.length) : 'blocked by mistake ' + wrong.length) + ' of ' + set[k].length);
    if (process.argv[2] === '-v') wrong.forEach((x) => console.log('    ' + JSON.stringify(x)));
  }
} finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }

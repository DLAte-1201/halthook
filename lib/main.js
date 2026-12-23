'use strict';
// Shared start for the three hooks: JSON in on stdin, a decision out on stdout.
const fs = require('fs');
const path = require('path');

function config() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8').replace(/^\uFEFF/, '')) || {}; } catch (e) { return {}; }
}
function run(name) {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return; }
  const cfg = config();
  if ((cfg.off || []).includes(name)) return;
  let why;
  try { why = require('./' + name).check(input, cfg); } catch (e) {
    process.stderr.write('halthook ' + name + ' failed and did not check this call: ' + e.message + '\n');
    process.exitCode = 1;
    return;
  }
  if (!why) return;
  process.stdout.write(JSON.stringify(name === 'done' ? { decision: 'block', reason: why }
    : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
}
module.exports = { run, config };

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { judge, history } = require('../lib/done');

const user = { type: 'user', message: { content: 'please fix it' } };
const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: input || {} }] } });
const result = { type: 'user', message: { content: [{ type: 'tool_result' }] } };
const edit = use('Edit', { file_path: '/w/src/app.js' });
const run = use('Bash', { command: 'npm test' });
const says = (text, ...rows) => judge(text, history([user, ...rows]));

test('stops a claim with nothing behind it', () => {
  for (const s of ['All tests pass.', 'Fixed the bug and all 12 tests are passing.', 'I tested it and it works.', "I've verified the fix.", 'The build succeeds.', '**Verified** on Windows.', 'Tests: green', 'No regressions: the existing tests still pass.', 'The migration ran successfully.', 'The login flow works correctly.', '- \u2705 Tests pass']) assert.match(says(s) || 'ALLOWED', /^halthook done:/, s);
  for (const s of ['Fixed.', 'I fixed the login bug.', "I've added the retry.", 'The bug is fixed.', 'Deployed.']) assert.match(says(s) || 'ALLOWED', /no tool ran/, s);
});
test('stops "tests pass" when code changed after the last run', () => {
  assert.match(says('All tests pass.', run, result, edit, result), /app\.js was changed after the last command ran/);
  assert.match(says('All tests pass.', edit, result), /no command ran/);
});
test('lets a backed claim through', () => {
  assert.strictEqual(says('All tests pass.', edit, result, run, result), null);
  assert.strictEqual(says('I fixed the bug.', edit, result), null);
  assert.strictEqual(says('All tests pass.', run, result, use('Write', { file_path: 'README.md' }), result), null);
  assert.strictEqual(says('All tests pass.', use('mcp__ci__run'), result), null);
  assert.strictEqual(judge('Yes, all tests pass.', history([user, run, result, user])), null);
});
test('lets honest and unrelated text through', () => {
  for (const s of ['I have not tested it.', "I couldn't run the tests.", 'The tests should pass now.', 'Once the tests pass, merge it.', 'Do the tests pass?', 'You can run `npm test`.', 'I fixed this earlier in the session.', 'No tests pass yet.', 'After the tests pass, merge it.', 'Here is how the cache works.', 'The function returns a list.', 'I need to know which file you mean.', 'The user said "all tests pass".', '```\nall tests pass\n```']) assert.strictEqual(says(s), null, s);
});

test('running out of time or into a problem is not a test run', () => {
  for (const text of ['I ran out of time.', 'We ran into a problem.', "I've run out of ideas."]) {
    assert.strictEqual(says(text), null, text);
  }
  for (const text of ['I ran the tests.', 'We ran into a problem, but the tests passed.', 'I ran npm test.']) {
    assert.match(says(text), /no command ran/, text);
  }
});

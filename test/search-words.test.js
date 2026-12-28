'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {check} = require('../lib/secrets');
function cases(blocked, commands) {
  for (const command of commands) test((blocked?'deny ':'allow ')+command,()=>{
    const reason = check({tool_name:'Bash',tool_input:{command},cwd:process.cwd()},{});
    assert.equal(!!reason,blocked,reason || command);
  });
}
cases(false,['git grep ".env"','git grep -n ".env" -- src','git grep -e .env src','git log -S ".env"','git log -S.env --oneline','git log -G .env -- src','git log --grep=".env"','git log --grep .env',
  'find src -name "*.js" -exec grep ".env" {} +','find src -name "*.js" -exec grep -n ".env" {} \\;','rg --color never ".env" src/','rg -d 2 ".env" src/','rg --max-depth 2 .env src','rg --sort path .env src','rg -j 4 .env src']);
cases(true,['grep "" .env','rg . .env','git grep -h "" -- .env','git grep --no-index KEY .env','grep -rh "" .env*','grep -r --include=.env KEY .','rg -uu -g ".env" "" .','find . -name ".e*" -exec grep "" {} +','git grep KEY .env','git grep KEY -- .env','git grep -e KEY .env','git grep --no-index KEY .env','git log -p -- .env','git log -p -S KEY -- .env','git log -S .env -p -- .env','git log --grep KEY -p .env',
  'find . -name .env -exec grep KEY {} +','find . -name .env -exec cat {} +','find . -exec grep KEY .env {} +','find src -exec grep -f .env {} +','find . -name "*.js" -exec grep x {} + -exec cat .env \\;',
  'rg --color never KEY .env','rg -d 2 KEY .env','rg --max-depth=2 KEY .env','rg -j4 KEY .env']);

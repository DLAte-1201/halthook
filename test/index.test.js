'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const fx = require('../bench/fixture');
const box = fx.newBox('index');
Object.assign(process.env, fx.env(box));
const cwd = path.join(box, 'repo');
fs.mkdirSync(cwd);
const git = (...args) => execFileSync('git', ['-c','user.name=t','-c','user.email=t@example.invalid', ...args],
  { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
const ask = command => require('../lib/wipe').check({tool_name:'Bash',tool_input:{command:'git '+command},cwd},{});
const file = path.join(cwd,'draft/a');
const put = text => { fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,text); };
git('init','-q');
put('base'); git('add','.'); git('commit','-qm','base');
test.after(() => fs.rmSync(box,{recursive:true,force:true,maxRetries:5}));

// Run exactly the Git argv in a disposable repo, even when the hook refuses.
function loss(argv, state) {
  test(state+' '+argv, () => {
    git('reset','--hard','HEAD');
    put('only staged'); git('add','draft/a');
    if (state==='missing') fs.unlinkSync(file);
    if (state==='different') put('work tree');
    const result = ask(argv);
    const blob = git('rev-parse',':draft/a').trim();
    git(...argv.split(' '));
    assert.ok(!fs.existsSync(file) || fs.readFileSync(file,'utf8')!=='only staged');
    assert.ok(!git('ls-files','-s').includes(blob));
    assert.ok(!git('diff','--cached').includes('only staged'));
    assert.ok(result,'hook passed '+argv);
  });
}
for (const cmd of ['rm -rf draft','rm draft/a','reset --merge','reset --hard','checkout -qf HEAD','switch -f --detach HEAD','restore -SW draft','restore -S -Ws HEAD draft/a','checkout HEAD draft/a','read-tree --reset -u HEAD']) loss(cmd,'same');
for (const cmd of ['reset','reset HEAD draft','reset --mixed','restore --staged draft','checkout HEAD draft/a','rm --cached -rf draft','add -u','add -A','update-index --remove draft/a','read-tree HEAD']) loss(cmd,'missing');
for (const cmd of ['reset','restore -S draft','add draft','add .','update-index draft/a','rm -f draft/a']) {
  loss(cmd,'different');
}
test('ordinary unstage, refresh and recovery keep a copy',()=>{
  git('reset','--hard','HEAD'); put('same'); git('add','.');
  for(const cmd of ['reset','reset --soft HEAD','restore -S draft','rm --cached draft/a','checkout -- draft','restore draft','add .','rm -nrf draft','checkout -b topic','switch -c topic','stash push','update-index --refresh'])
    assert.equal(ask(cmd),null,cmd);
});
test('new staged path without force and stash removal',()=>{
  git('reset','--hard','HEAD');
  fs.writeFileSync(path.join(cwd,'new'),'new');
  git('add','new');
  for(const cmd of ['reset --merge','rm -rf .','restore -SW new']) assert.ok(ask(cmd),cmd);
  git('stash','push','-q');
  for(const sub of ['drop','clear']) {
    if(sub==='clear') { put('stash'); git('stash','push','-q'); }
    assert.ok(ask('stash '+sub));
    git('stash',sub);
    assert.equal(git('stash','list'),'');
    assert.equal(ask('stash '+sub),null);
  }
});

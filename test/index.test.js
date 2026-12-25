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
for (const cmd of ['reset --har','reset --mer','restore --stag --work draft/a','checkout --for HEAD','rm -rf draft','rm -f draft/a','reset --merge','reset --hard','checkout -qf HEAD','switch -f --detach HEAD','restore -SW draft','restore -S -Ws HEAD draft/a','checkout HEAD draft/a','read-tree --reset -u HEAD']) loss(cmd,'same');
for (const cmd of ['reset','reset HEAD draft','reset --mixed','restore --staged draft','checkout HEAD draft/a','rm --cached -rf draft','add -u','add -A','update-index --remove draft/a','read-tree HEAD']) loss(cmd,'missing');
loss('rm -f draft/a','different');
test('staging and unstaging preserve the newer working files',()=>{
  git('reset','--hard','HEAD');
  const fresh = path.join(cwd,'draft/added');
  put('tracked'); fs.writeFileSync(fresh,'fresh'); git('add','draft');
  put('changed'); fs.writeFileSync(fresh,'changed');
  assert.match(git('status','--short'),/MM draft\/a\s+AM draft\/added/);
  for (const cmd of ['add draft/a','add .','add -A','add -u','commit -am next','commit -nam next','reset','reset draft/a','restore --staged draft/added','reset --keep','read-tree --empty','update-index --force-remove draft/a','update-index draft/a'])
    assert.equal(ask(cmd),null,cmd);
  for (const cmd of ['reset --hard','reset --merge','restore -S -W draft','checkout HEAD -- draft','rm -f draft/added'])
    assert.ok(ask(cmd),cmd);
});
test('ordinary unstage, refresh and recovery keep a copy',()=>{
  git('reset','--hard','HEAD'); put('same'); git('add','.');
  for(const cmd of ['reset','reset --soft HEAD','restore -S draft','rm --cached draft/a','checkout -- draft','restore draft','add .','rm -nrf draft','checkout -b topic','switch -c topic','stash push','update-index --refresh'])
    assert.equal(ask(cmd),null,cmd);
});
test('new staged path',()=>{
  git('reset','--hard','HEAD');
  fs.writeFileSync(path.join(cwd,'new'),'new');
  git('add','new');
  for(const cmd of ['reset --merge','rm -rf .','restore -SW new']) assert.ok(ask(cmd),cmd);
  assert.throws(()=>git('rm','new'),/staged/);
  git('reset','--keep');
  assert.equal(fs.readFileSync(path.join(cwd,'new'),'utf8'),'new');
});
test('stash drop and clear require a stash',()=>{
  put('stash'); git('stash','push','-q');
  for(const sub of ['drop','clear']) {
    if(sub==='clear') { put('stash'); git('stash','push','-q'); }
    assert.ok(ask('stash '+sub));
    git('stash',sub);
    assert.equal(git('stash','list'),'');
    assert.equal(ask('stash '+sub),null);
  }
});

test('only a working copy changes, or remains, on disk',()=>{
  git('reset','--hard','HEAD'); put('staged'); git('add','.');
  for(const cmd of ['reset --keep','restore --source=HEAD draft','restore -sHEAD draft','checkout -f -- draft/a','checkout-index -af'])
    assert.equal(ask(cmd),null,cmd);
  put('different');
  assert.ok(ask('checkout-index -af'));
  assert.ok(ask('restore --source=HEAD draft'));
  git('reset','HEAD');
  assert.equal(ask('reset --merge'),null);
  git('reset','--merge');
  assert.equal(fs.readFileSync(file,'utf8'),'different');
});
test('new staged file actually removed by merge reset or recursive git rm',()=>{
  for(const cmd of ['rm -rf draft','reset --merge']) {
    git('reset','--hard','HEAD');
    const fresh = path.join(cwd,'draft/new');
    fs.writeFileSync(fresh,'only copy');
    git('add','draft/new');
    const why = ask(cmd);
    git(...cmd.split(' '));
    assert.equal(fs.existsSync(fresh),false);
    assert.equal(git('ls-files','draft/new'),'');
    assert.ok(why);
  }
});
for (const [operation,action] of [['rebase','abort'],['cherry-pick','abort'],['revert','abort'],['merge','abort'],['rebase','skip'],['cherry-pick','skip'],['revert','skip']]) {
  test(operation+' --'+action+' removes a staged resolution',()=>{
    const repo = fs.mkdtempSync(path.join(box,'abort-'));
    const g = (...args) => execFileSync('git',['-c','user.name=t','-c','user.email=t@example.invalid',...args],
      {cwd:repo,windowsHide:true,stdio:['ignore','pipe','pipe']});
    const f = path.join(repo,'note');
    const save = text => { fs.writeFileSync(f,text); g('add','note'); g('commit','-qm',text); };
    g('init','-q','-b','one');
    save('base'); g('checkout','-qb','two'); save('other');
    if (operation!=='revert') g('checkout','-q','one');
    save('mine');
    assert.throws(()=>g(operation, operation==='revert' ? 'HEAD~' : 'two'));
    const call = {tool_name:'Bash',tool_input:{command:'git '+operation+' --'+action},cwd:repo};
    assert.equal(require('../lib/wipe').check(call,{}),null);
    fs.writeFileSync(f,'new resolution'); g('add','note');
    const why = require('../lib/wipe').check(call,{});
    g(operation,'--'+action);
    assert.notEqual(fs.readFileSync(f,'utf8'),'new resolution');
    assert.notEqual(g('show',':note').toString(),'new resolution');
    assert.ok(why);
  });
}
test('forced checkout of the previous branch',()=>{
  git('reset','--hard','HEAD');
  git('checkout','-qb','elsewhere');
  put('only staged'); git('add','.');
  const why = ask('checkout -f -');
  git('checkout','-f','-');
  assert.equal(fs.readFileSync(file,'utf8'),'base');
  assert.equal(git('show',':draft/a'),'base');
  assert.ok(why);
});

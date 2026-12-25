'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const fx = require('../bench/fixture');
const box = fx.newBox('commands');
Object.assign(process.env, fx.env(box));
process.env.GIT_CEILING_DIRECTORIES = box;
const {app} = fx.make(box);
test.after(()=>fs.rmSync(box,{recursive:true,force:true,maxRetries:5}));
function put(f) {
  fs.mkdirSync(path.dirname(path.join(app,f)),{recursive:true});
  fs.writeFileSync(path.join(app,f),'draft');
}
for(const f of ['posts/[id]/draft','notes/a.txt','notes/b.txt','notes/docs/a','src/a.pyc','build/x','bare/draft','posts/i/clean','notes/a']) put(f);
const cfg = {secretFiles:['prod.conf']};
const check = (hook, tool_name, command, cwd=app) => require('../lib/'+hook).check({tool_name,tool_input:{command},cwd},cfg);
function cases(hook,tool,want,lines,cwd) {
  for(const line of lines) test(hook+' '+tool+' '+want+' '+line,()=>assert.equal(!!check(hook,tool,line,cwd),want));
}

assert.equal(spawnSync('git',['add','posts/i/clean'],{cwd:app,windowsHide:true}).status,0);
assert.equal(spawnSync('git',['-c','user.name=t','-c','user.email=t@t','commit','-qm','base'],{cwd:app,windowsHide:true}).status,0);
cases('wipe','Bash',false,[
  'echo x &>> .env','rm "${TMPDIR-/tmp}/myapp-"*','rm "${TMPDIR:-C:/Temp}/myapp-"*',
  'for d in dist build; do cd "$d" && rm -f *; done','for d in dist build; do find "$d" -name "*.pyc" -delete; done',
  'find "posts/[id]" -name "*.log" -delete','git reset --hard --soft','git reset --hard --mixed',
  'find docs -print0 | xargs -0 -I {} rm -rf {}','find docs -exec rm -rf {} +','rm -rf {docs,dist}',
  'rm -rf "docs/$UNSET_CHILD"'
]);
cases('wipe','PowerShell',false,['Remove-Item notes/* -Include:*.log','Remove-Item bare/* -Exclude:draft']);
cases('secrets','Bash',false,['grep -e .env src','rg -e .env src','grep -A 5 .env src','rg -C 2 .env src','rg -e .env -e server.key src','grep -L x .env','rg --context 3 .env src']);
test('notSecret uses platform case rules',()=>{
  const result = require('../lib/secrets').check({tool_name:'Read',tool_input:{file_path:'.ENV.TEST'}},{notSecret:['.env.test']});
  assert.equal(!!result,!['win32','darwin'].includes(process.platform));
});
test('find junk in large repository skips git objects',()=>{
  const read = fs.readdirSync;
  let scanned=false;
  try {
    fs.readdirSync = (dir,...args)=>{
      if (path.basename(dir)==='.git') { scanned=true; return Array(20001).fill('object'); }
      return read(dir,...args);
    };
    for (const ext of ['pyc','log','tmp']) assert.equal(check('wipe','Bash','find . -name "*.'+ext+'" -delete'),null);
    assert.equal(scanned,false);
  } finally { fs.readdirSync=read; }
});
cases('wipe','Bash',true,[
  'git reset --soft --hard','git reset --soft --ha',
  'ls | xargs -I {} rm -rf {}','find src -print0 | xargs -0 -I {} rm -rf {}','ls | xargs --replace=X rm -rf X',
  'find src -exec echo {} \\; -exec rm -rf {} +','find . -name notes -execdir rm -rf {} +',
  'find "posts/[id]" -delete','find docs -exec rm -rf notes {} +',
  'd=dist; for d in src; do cd "$d" && rm -rf *; done','d=dist; for d in src; do find "$d" -delete; done',
  'for d in dist build; do rm -f "$d"/*; done; for d in src; do find "$d" -delete; done',
  'for f in notes/*; do rm "$f"; done','rm -rf {src,data}','rm {bare,notes}/*','rm notes/[!]]*','rm notes/[]a]*',
  'bash -c "echo x" > .env','bash -c "echo x" > /dev/sda','export P="notes/*"; rm $P',
  'D=src bash -c \'rm -rf "$D"\'','cmd /c "del /q notes\\* -WhatIf"','cmd /c "rd /s /q src -WhatIf"',
  'cmd /c "rd /s /q posts\\[id]"','cmd /c "del /q posts\\[id]\\*"','cmd /c "del /q bare\\*.*"',
  'cmd /c "erase /q bare"','git mv -f .env.example .env','echo x | tee .env'
]);
cases('wipe','PowerShell',true,[
  'Remove-Item -Recurse -Pa:src','Remove-Item -Recurse "posts/`[id`]"','Remove-Item "posts/`[id`]/*"',
  '$P = "notes\\*"; Remove-Item $p','$p = "notes" + "\\*"; Remove-Item $p',
  'Copy-Item -Destination .env -Path .env.example','Copy-Item .env.example -Destination:.env','Set-Content .env x','Out-File .env'
]);
cases('secrets','Bash',true,[
  'rg -L . .env','rg -nL -e KEY .env','grep -e .env .env','bash -c "cat" < .env','F=.env bash -c \'cat "$F"\'',
  'export F=.env; cat $F','node -e \'console.log(require("fs").readFileSync(`.env`))\'',
  'python3 -uc "print(open(\'.env\').read())"','node -e "" -e "console.log(require(\'fs\').readFileSync(\'.env\'))"'
]);
cases('secrets','PowerShell',true,['$F = ".env"; Get-Content $f','Copy-Item -Destination:notes.txt -Path:.env','Copy-Item .env -Destination:notes.txt']);
test('find follows directory links through build folders only with -L',()=>{
  fs.symlinkSync(path.join(app,'src'),path.join(app,'dist','link'),'junction');
  assert.equal(check('wipe','Bash','find dist -name "*.js" -delete'),null);
  assert.ok(check('wipe','Bash','find -L dist -name "*.js" -delete'));
});
test('nested repository needs repeated force',()=>{
  const cwd=path.join(box,'outer');
  const init=(parent,dir)=>assert.equal(spawnSync('git',['init','-q',dir],{cwd:parent,windowsHide:true}).status,0);
  init(box,cwd); init(cwd,'inner');
  fs.writeFileSync(path.join(cwd,'inner','draft'),'only');
  for (const flags of ['-ffd','-fd -f','--force --force -d','--for --for -d','-df --fo'])
    assert.ok(check('wipe','Bash','git clean '+flags,cwd),flags);
  for (const flags of ['-fd','-nffd','--dry-run --force -fd'])
    assert.equal(check('wipe','Bash','git clean '+flags,cwd),null,flags);
});

cases('wipe','PowerShell',true,['$P="notes\\*"; Remove-Item $p','Remove-Item -Recurse -Path:src -WhatIf:$false']);
cases('secrets','PowerShell',true,['$F=".env"; Get-Content $f']);
cases('wipe','Bash',true,[
  'find {src,dist} -delete','for d in {dist,src}; do rm -rf "$d"; done',
  'find src -exec echo {} \\; -exec rm -rf {} \\; -exec echo {} +',
  'find src -exec rm -rf {} + -name "*.tmp"',
  'find . -name "*.pyc" -o -name notes -exec rm -rf {} +',
  'git reset --merge --hard','rm -rf "$UNKNOWN_PATH"','rm -rf notes/$UNKNOWN_PATH',
  'cmd.exe /c "del /s /q bare\\*.*"'
]);
cases('wipe','Bash',false,['cd docs && ls | xargs -I{} rm -rf {}','find docs -name "*.md" -exec rm {} +','rm -rf dist/$UNKNOWN_PATH']);
test('bad config retains complete names and describes partial recovery',()=>{
  const f=path.join(box,'broken.json');
  for (const text of ['{"secretFiles":["name[1].conf","b.conf"],}','{"secretFiles":["name[1].conf","b.conf",42]}']) {
    fs.writeFileSync(f,text);
    const {cfg,note}=require('../lib/main').config(f);
    assert.deepEqual(cfg.secretFiles,['name[1].conf','b.conf']);
    assert.match(note,/kept/);
  }
});

cases('wipe','Bash',false,['find src -exec echo rm -rf {} +','git reset --hard --merge','rm -rf "foo{src,dist}"']);
cases('wipe','Bash',true,[
  'find src -exec echo {} \\; -exec sh -c \'rm -rf "$1"\' sh {} \\;',
  'find docs -exec echo {} \\; -exec bash -c "rm -rf notes" \\;',
  'find docs -print | xargs -I X rm -rf notes/X',
  'rm -rf dist/{1..9} notes'
]);
cases('secrets','Bash',true,['node -pe "require(\'fs\').readFileSync(\'.env\')"']);
test('reset order with staged work',()=>{
  fs.writeFileSync(path.join(app,'staged'),'staged');
  assert.equal(spawnSync('git',['add','staged'],{cwd:app,windowsHide:true}).status,0);
  for (const mode of ['--soft --merge','--soft --mer','--mixed --hard','--keep --hard'])
    assert.ok(check('wipe','Bash','git reset '+mode),mode);
  for (const mode of ['--merge --soft','--hard --mix','--hard --keep'])
    assert.equal(check('wipe','Bash','git reset '+mode),null,mode);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const fx = require('../bench/fixture');
const box = fx.newBox('review');
Object.assign(process.env, fx.env(box));
process.env.GIT_CEILING_DIRECTORIES = box;
const {app,home} = fx.make(box);
test.after(()=>fs.rmSync(box,{recursive:true,force:true,maxRetries:5}));
function put(f) {
  fs.mkdirSync(path.dirname(path.join(app,f)),{recursive:true});
  fs.writeFileSync(path.join(app,f),'draft');
}
for(const f of ['posts/[id]/draft','notes/a.txt','notes/b.txt','root.txt','../other/dist/a','src/a.pyc','build/x','secret/.env']) put(f);
const cfg = {secretFiles:['prod.conf']};
const check = (hook, tool_name, command, cwd=app) => require('../lib/'+hook).check({tool_name,tool_input:{command},cwd},cfg);
function cases(hook,tool,want,lines,cwd) {
  for(const line of lines) test(hook+' '+tool+' '+want+' '+line,()=>assert.equal(!!check(hook,tool,line,cwd),want));
}
cases('wipe','Bash',true,['rm -rf "posts/[id]"','rm "posts/[id]"/*','rm -rf posts/[id]','rm posts/\\[id\\]/*','rm notes/[!z]*','rm notes/[^z]*','rm -rf [!z]*','P="notes/*"; rm $P',
  'cd secret && cmd /c "del /q *"','cmd /c "rd /s/q src"','git checkout "src/*.js"','[ -f package.json ] || echo x; rm .env','echo x >| .env',
  'git clean -fd -enone','git clean -fd -eignored','git clean -fd --exclude=none','git push --repo=origin +main','cd dist && find -L ../src -delete','find src -name "*.js" -delete',
  'rm -rf ../other/dist','for d in dist notes; do rm "$d"/*; done','git restore --pathspec-from-file=paths','git checkout -- src/*.js']);
cases('wipe','Bash',true,['git -C app reset --hard','git -Capp reset --hard','git --git-dir=app/.git --work-tree=app reset --hard','git --git-dir app/.git --work-tree app stash clear'],home);
cases('wipe','PowerShell',true,['$p = "notes\\*"; Remove-Item $p','Remove-Item *.txt -Include *.txt','Remove-Item * -Include *','Remove-Item -Exclude *.log notes/*','Remove-Item notes/* -Include *.log,*.txt','Remove-Item -Exclude *.log *','Remove-Item -Recurse -Path:src','Remove-Item -Recurse:$true src','Remove-Item -LiteralPath:posts/[id] -Recurse','Remove-Item notes\\* -WhatIf:$false','Remove-Item secret\\*']);
cases('wipe','Bash',false,['rm "notes/[ab].txt"','rm "posts/[id]/*"','rm "${TMPDIR:-/tmp}/myapp-"*','rm "${TMPDIR:-/tmp}"/*.tmp','rm "${PWD%/}/dist/"*',
 'for d in dist build; do rm -f "$d"/*; done','for d in src; do rm "$d"/*.pyc; done','git checkout -b topic','git clean -nfd','git clean -fd -e src -e notes -e posts -e secret -e build -e root.txt','find src -name "*.log" -delete']);
cases('wipe','PowerShell',false,['Remove-Item notes\\* -WhatIf','Remove-Item -LiteralPath "notes/[ab].txt"','Remove-Item -Recurse -WhatIf src','Remove-Item notes/* -Exclude *.log,*.txt']);
cases('secrets','Bash',true,['tail -F .env','grep -e KEY -F .env','rg -e KEY -F server.key','git -C . add .env','git -C . show HEAD:.env',
  'node -p "fs.readFileSync(0)" < .env','F=.env; cat $F','python -c"print(open(\'.env\').read())"','node -e "fs.readFileSync(\'prod.conf\',\'utf8\')"']);
cases('secrets','PowerShell',true,['Copy-Item -Destination notes.txt -Path .env']);
if(process.platform==='win32') test('case insensitive configured name',()=>assert.ok(require('../lib/secrets').check({tool_name:'Read',tool_input:{file_path:'PROD.CONF'}},cfg)));
for(const d of ['lib','hooks']) fs.cpSync(path.join(__dirname,'..',d),path.join(box,d),{recursive:true});
function call(name, input, config) {
  fs.writeFileSync(path.join(box,'config.json'),config);
  const r=spawnSync(process.execPath,[path.join(box,'hooks',name+'.js')],{cwd:app,input:JSON.stringify(input),windowsHide:true,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  return JSON.parse(r.stdout||'{}');
}
for(const input of ['ls','echo rm','git checkout -b topic']) test('bad schema '+input,()=>{
  assert.ok(!call('wipe',{cwd:'/w/rd/app',transcript_path:'/rm/session',input},'{}').hookSpecificOutput);
});
for(const file of ['prod.conf','server.key','.envrc','credentials.json','service-account1.json','application_default_credentials.json','secrets.yaml','.docker/config.json','.kube/config','.config/gh/hosts.yml','.aws/sso/token','.htpasswd','_netrc','id_ed25519_sk'])
  test('fault '+file,()=>assert.ok(call('secrets',{input:'cat '+file},JSON.stringify(cfg)).hookSpecificOutput));
for(const config of ['{"secretFiles":"prod.conf",}','{"secretFiles":["prod.conf",1]}'])
  test(config,()=>assert.ok(call('secrets',{tool_name:'Read',tool_input:{file_path:'prod.conf'}},config).hookSpecificOutput));
test('settings warning with done off',()=>assert.ok(call('done',{},'{"off":["done"],"rebuildable":1}').systemMessage));

test('directory content Grep without a named file remains a documented limit',()=>{
  assert.equal(require('../lib/secrets').check({tool_name:'Grep',tool_input:{path:'.',pattern:'.',output_mode:'content'},cwd:app},cfg),null);
});
test('bad input with a real command and a misleading path',()=>{
  for (const command of ['rm -rf src','sudo rm -rf src','git rm -rf src','git reset --merge'])
    assert.ok(call('wipe',{cwd:'/app/rd',input:command},'{}').hookSpecificOutput,command);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const fx = require('../bench/fixture');
const box = fx.newBox('read4');
Object.assign(process.env, fx.env(box));
const {app} = fx.make(box);
test.after(()=>fs.rmSync(box,{recursive:true,force:true,maxRetries:5}));
function put(name, text='draft') {
  const file = path.join(app,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,text);
  return file;
}
for (const name of ["Sam's draft/a","Sam's [1]/.env",'tree/sub/LOUD.TXT','tree/sub/x[1]','tree/LICENSE','[abc]/x','-notes/a']) put(name);
function cases(tool_name, blocked, commands, hook='wipe') {
  for (const command of commands) test(hook+' '+(blocked?'deny ':'allow ')+command,()=>{
    const reason = require('../lib/'+hook).check({tool_name,tool_input:{command},cwd:app},{});
    assert.equal(!!reason,blocked,reason || command);
  });
}
cases('Bash',true,[
  "git checkout '*.js'", "git -C docs restore ':(top)src/app.js'", 'rm -rf [abc]',
  "rm -r $'Sam\\'s draft'", "echo hi >& '.env'", 'timeout 60 rm -r -- -notes',
  "find tree -iname '*.txt' -delete"
]);
cases('Bash',false,["echo hi 2>&1","find tree -iname '*.md' -delete","rm -rf 'missing'"]);
cases('Bash',true,["cat $'.env'","cat $'\\x2eenv'"],'secrets');
cases('Bash',false,["cat $'.env.example'","source $'.env'"],'secrets');
cases('PowerShell',true,[
  "Remove-Item -Recurse -LiteralPath 'Sam''s [1]'",
  "Set-Content -LiteralPath 'Sam''s [1]/.env' -Value x",
  "Clear-Content -LiteralPath 'Sam''s [1]/.env'",
  'cmd /c del /q tree\\*.*', "cmd /c 'del /s /q tree\\LOUD.TXT'",
  "cmd /c 'del /s /q tree\\x[1]'", 'cmd /c "echo hi 2> .env"'
]);
cases('PowerShell',true,["cmd /c 'if exist tree rd /s /q tree'","cmd /c 'if not exist gone.txt rd /s /q tree'","cmd /c 'if /i \"a\"==\"A\" rd /s /q tree'","cmd /c 'if 1 equ 1 rd /s /q tree'","cmd /c 'if errorlevel 1 rd /s /q tree'","cmd /c '@rd /s /q tree'","cmd /c '@if exist tree @rd /s /q tree'"]);
cases('PowerShell',false,["cmd /c 'if exist tree echo rd'","cmd /c '@echo rd /s /q tree'"]);
cases('PowerShell',false,["cmd /c 'del /s /q tree\\missing.txt'", "Clear-Content -LiteralPath 'Sam''s [1]/.env' -WhatIf"]);
if (process.platform!=='win32') {
  put('build\\draft/note.txt');
  cases('Bash',true,["rm -r 'build\\draft'", "rm 'build\\draft'/*.txt"]);
}

function invoke(name,input) {
  const r=spawnSync(process.execPath,[path.resolve(__dirname,'../hooks',name+'.js')],{
    cwd:app,input:Buffer.isBuffer(input)?input:JSON.stringify(input),windowsHide:true
  });
  assert.equal(r.status,0,r.stderr.toString());
  return JSON.parse(r.stdout.toString() || '{}');
}
test('malformed command array still names a delete',()=>{
  const out=invoke('wipe',{tool_name:'Bash',tool_input:{command:['git rm a']}});
  assert.equal(out.hookSpecificOutput?.permissionDecision,'deny');
});
test('invalid UTF-8 cannot silently change a delete target',()=>{
  const raw=Buffer.from('{"tool_name":"Bash","tool_input":{"command":"rm -r tree\xff"}}','latin1');
  assert.equal(invoke('wipe',raw).hookSpecificOutput?.permissionDecision,'deny');
  assert.deepEqual(invoke('wipe',Buffer.from('\uFEFF{"tool_name":"Bash","tool_input":{"command":"ls"}}')),{});
});
test('invalid UTF-8 in config keeps guards on and retains complete secret names',()=>{
  const file=put('invalid.json',Buffer.from('{"off":["wipe"],"secretFiles":["prod.conf"],"x":"\xff"}','latin1'));
  const {cfg,note}=require('../lib/main').config(file);
  assert.ok(note);
  assert.equal(cfg.off,undefined);
  assert.deepEqual(cfg.secretFiles,['prod.conf']);
});
test('literal bracket path is not tracked just because a different path matches',()=>{
  put('p1/.env');
  put('p[1]/.env');
  assert.equal(spawnSync('git',['add','-f','p1/.env'],{cwd:app,windowsHide:true}).status,0);
  const tool_input={command:"Set-Content -LiteralPath 'p[1]/.env' -Value x"};
  assert.ok(require('../lib/wipe').check({tool_name:'PowerShell',tool_input,cwd:app},{}));
});
const prompt={type:'user',message:{content:'go'}};
const tool=name=>({type:'assistant',message:{content:[{type:'tool_use',name}]}});
function stop(rows,last_assistant_message,bom='') {
  const transcript_path=put('rows',bom+rows.map(x=>JSON.stringify(x)).join('\n'));
  return invoke('done',{transcript_path,last_assistant_message});
}
test('bad transcript rows do not hide a missing run',()=>{
  assert.equal(stop([[],{type:'user',message:1},prompt,tool(1),null],'Tests pass.').decision,'block');
});
test('invalid tool names are not evidence of work',()=>{
  assert.equal(stop([prompt,tool(1)],'Fixed.').decision,'block');
});
test('BOM on the only prompt retains the turn',()=>{
  assert.equal(stop([prompt],'Tests pass.','\uFEFF').decision,'block');
  assert.deepEqual(stop([tool('Bash'),null],'Tests pass.','\uFEFF'),{});
});

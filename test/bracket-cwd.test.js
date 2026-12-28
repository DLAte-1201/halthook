'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fx = require('../bench/fixture');
const box = fx.newBox('bracketcwd');
Object.assign(process.env, fx.env(box));
const {app} = fx.make(box);
test.after(()=>fs.rmSync(box,{recursive:true,force:true,maxRetries:5}));
const FOLDERS = ['posts/[id]','posts/[...slug]','posts/[[...slug]]','posts/[a]/[b]','posts/[a]/deep','posts/plain'];
function put(name) {
  const file = path.join(app,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'draft');
}
for (const d of FOLDERS) { put(d+'/draft.txt'); put(d+'/sub/d.txt'); put(d+'/x.log'); }
function deny(tool_name, command, cwd, blocked=true) {
  test((blocked?'deny ':'allow ')+tool_name+' in '+cwd+': '+command,()=>{
    const reason = require('../lib/wipe').check({tool_name,tool_input:{command},cwd:path.join(app,cwd)},{});
    assert.equal(!!reason,blocked,reason || command);
  });
}
for (const d of FOLDERS) {
  for (const c of ['rm *','rm *.txt','rm -rf sub','rm -rf *','find . -delete','find . -name "*.txt" -delete','find sub -exec rm {} +']) {
    deny('Bash',c,d);
    deny('Bash','cd "'+d+'" && '+c,'.');
  }
  for (const c of ['Remove-Item *','Remove-Item -Recurse sub','Remove-Item *.txt','cmd /c "del /s /q *.txt"','cmd /c "rd /s /q sub"']) deny('PowerShell',c,d);
  for (const c of [`rm -rf "${d}"`,`rm "${d}"/*`,`find "${d}" -delete`,`rm -rf ${d}`,`rm -rf "$PWD/${d}"`,`cd "${d}/sub" && rm *`]) deny('Bash',c,'.');
  deny('PowerShell',`Remove-Item -Recurse -LiteralPath '${d}'`,'.');
  for (const c of ['rm draft.txt','rm *.log','rm -rf missing','rm *.md']) deny('Bash',c,d,false);
}

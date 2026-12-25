'use strict';
const fx = require('./fixture');
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const box = fx.newBox('time');
try {
  Object.assign(process.env, fx.env(box));
  const {app} = fx.make(box);
  for (const [hook,command] of [['wipe','git reset --hard'],['wipe','rm src/*'],['wipe','npm test'],['secrets','cat .env'],['done','']]) {
    const input = JSON.stringify({cwd:app,tool_name:'Bash',tool_input:{command}});
    const samples = [];
    for (let i=0;i<9;i++) {
      const t = performance.now();
      execFileSync(process.execPath,[path.resolve(__dirname,'../hooks/'+hook+'.js')],{input,cwd:app,windowsHide:true});
      samples.push(performance.now()-t);
    }
    console.log(hook,command,Math.round(samples.sort((a,b)=>a-b)[4]));
  }
} finally { fs.rmSync(box,{recursive:true,force:true,maxRetries:5}); }

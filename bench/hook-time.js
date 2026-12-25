'use strict';
const fx = require('./fixture');
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const box = fx.newBox('time');
try {
  Object.assign(process.env, fx.env(box));
  const {app} = fx.make(box);
  // Optional local baseline. Alternate the order to share changes in PC load.
  const roots = [...process.argv.slice(2).map(d=>path.resolve(d)),path.resolve(__dirname,'..')];
  for (const [hook,command] of [['wipe','git reset --hard'],['wipe','rm src/*'],['wipe','npm test'],['secrets','cat .env'],['done','']]) {
    const input = JSON.stringify({cwd:app,tool_name:'Bash',tool_input:{command}});
    const samples = roots.map(()=>[]);
    for (let i=0;i<9;i++) {
      for (let j=0; j<roots.length; j++) {
        const k = (i+j)%roots.length;
        const t = performance.now();
        execFileSync(process.execPath,[path.join(roots[k],'hooks',hook+'.js')],{input,cwd:app,windowsHide:true});
        samples[k].push(performance.now()-t);
      }
    }
    console.log(hook,command,...samples.map(s=>Math.round(s.sort((a,b)=>a-b)[4])));
  }
} finally { fs.rmSync(box,{recursive:true,force:true,maxRetries:5}); }

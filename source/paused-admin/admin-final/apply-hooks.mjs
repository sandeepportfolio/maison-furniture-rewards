// node apply.mjs <hooks.md> <tree> base|live
import {readFileSync as r,writeFileSync as w} from 'node:fs'; const [,,doc,tree,kind]=process.argv; const s=r(doc,'utf8');
const re=/### Hook (\S+) \[(any|base|live)\] `([^`]+)`[^\n]*\n(?:(?!### Hook)[\s\S])*?Find:\n\n```\w+\n([\s\S]*?)\n```\n\nReplace with:\n\n```\w+\n([\s\S]*?)\n```\n/g; let bad=0;
for(const [,id,ap,f,a,b] of s.matchAll(re)){ if(ap!=='any'&&ap!==kind)continue; const p=tree+'/'+f; const t=r(p,'utf8'); const n=t.split(a).length-1; console.log(id,ap,f,n===1?'ok':`FOUND ${n}`); if(n!==1){bad++;continue} w(p,t.replace(a,()=>b)); } process.exit(bad?1:0);

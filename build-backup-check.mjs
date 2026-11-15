import { readFile, writeFile } from 'node:fs/promises';
const source=(await readFile(new URL('store.mjs',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
const logic=`const validate=(()=>{${source}\nreturn validateState;})();`;
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>检查小冰箱备份</title><style>body{margin:0;padding:32px 22px;background:#f5f2e9;color:#304d42;font:15px/1.8 system-ui}main{max-width:630px;margin:auto}h1{font:30px Georgia,serif}label{display:block;margin-top:24px}input,button{font:inherit;padding:12px;max-width:100%;box-sizing:border-box}button{display:block;margin-top:22px;border:0;border-radius:4px;background:#3d5b48;color:#fffdf4}button:disabled{opacity:.5}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#e2e7dc;padding:18px;border-radius:4px}small{color:#72826b}#status{white-space:pre-wrap}</style></head><body><main><h1>先把日子检查好。</h1><p>选择刚刚保存的冰箱 JSON，核对食物、冰箱贴和日记。文件只在本页读取，不会上传到任何地方，也不会修改现在线上的冰箱。</p><label for="file">选择 fridge-backup.json</label><input id="file" type="file" accept=".json,application/json"><p id="status" role="status" aria-live="polite">还没有选择文件。</p><pre id="details" hidden></pre><button id="download" disabled>另存已检查的备份</button><p><small>通过后请核对数量和物品名字，再保留原文件与新文件两份。JSON 不是网页截图；遇到错误先停下，不要重新部署。</small></p></main><script>${logic}
let verified=null;
const el=id=>document.getElementById(id);
async function sha(state){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(state)));return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');}
el('file').onchange=async()=>{
 verified=null;el('download').disabled=true;el('details').hidden=true;
 const file=el('file').files[0];if(!file)return;
 try{
  if(file.size>1024*1024)throw new Error('文件超过1MB，请检查是否选中了完整JSON备份。');
  let raw;try{raw=JSON.parse(await file.text());}catch{throw new Error('这不是有效JSON。可能保存成了HTML网页。请先保留文件，不要部署。');}
  if(raw.format==='little-fridge-backup'&&raw.backupVersion!==1)throw new Error('暂不支持这个备份版本，请保留原文件。');
  const state=validate(raw.format==='little-fridge-backup'?raw.state:raw);
  const hash=await sha(state);
  if(raw.format==='little-fridge-backup'&&raw.sha256!==hash)throw new Error('备份校验不一致，请保留原文件并重新导出。');
  verified={format:'little-fridge-backup',backupVersion:1,exportedAt:new Date().toISOString(),sourceMode:raw.sourceMode||(raw.demo?'demo':'persistent'),sha256:hash,state};
  el('status').textContent='检查通过：'+state.foods.length+'样食物、'+state.magnets.length+'枚冰箱贴、'+state.events.length+'条日记。请核对下面的名字是否是你刚刚的冰箱。';
  el('details').textContent='食物：\\n'+state.foods.map(f=>f.name+' · '+f.quantity+f.unit).join('\\n')+'\\n\\n冰箱贴：\\n'+state.magnets.map(m=>m.label).join('\\n')+'\\n\\n最近日记：\\n'+state.events.slice(-5).map(e=>(e.actor==='human'?'樾':e.actor==='agent'?'涧':'小冰箱')+' · '+e.text).join('\\n');
  el('details').hidden=false;el('download').disabled=false;
 }catch(error){el('status').textContent=error.message;}
};
el('download').onclick=()=>{if(!verified)return;const url=URL.createObjectURL(new Blob([JSON.stringify(verified,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='little-fridge-checked-backup.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);};
</script></body></html>`;
await writeFile(new URL('backup-check.html',import.meta.url),html);
console.log('Built offline backup-check.html; no upload or network requests.');

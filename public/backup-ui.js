const el=id=>document.getElementById(id);
let checked=null;
async function api(path,body) {
  const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const result=await response.json();if(!response.ok)throw new Error(result.error||"没完成。备份文件还在，别删。");return result;
}
el('backup-open').addEventListener('click',async()=>{
  checked=null;el('backup-import').disabled=true;el('backup-file').value='';el('backup-status').textContent='';
  el('backup-dialog').showModal();
  try{const state=await api('/api/state');el('backup-mode').textContent=state.demo?"体验版重启后会恢复成示例。先下载完整备份再动。":"现在用的是持久存储。但还是留着独立备份，改版的时候更安心。";}
  catch(error){el('backup-status').textContent=error.message;}
});
el('backup-close').onclick=()=>el('backup-dialog').close();
el('backup-file').addEventListener('change',async()=>{
  checked=null;el('backup-import').disabled=true;const file=el('backup-file').files[0];if(!file)return;
  el('backup-status').textContent='正在检查，还没有写入冰箱…';
  try{
    if(file.size>1024*1024)throw new Error("文件超过 1 MB。选从冰箱导出的 JSON 备份。");
    let backup;try{backup=JSON.parse(await file.text());}catch{throw new Error("文件不是有效 JSON。保留原文件，确认下载的不是网页 HTML。");}
    const result=await api('/api/import/validate',{backup});
    const counts=`${result.counts.foods} 样食物、${result.counts.magnets} 枚冰箱贴、${result.counts.events} 条日记`;
    el('backup-status').textContent=result.canImport?`检查通过：${counts}。核对一下，点下面的按钮才会写入。`:`检查通过：${counts}。当前不是空存储，不导入，不会覆盖已有内容。`;
    if(result.canImport){checked={backup,sha256:result.sha256,expectedRevision:result.targetRevision};el('backup-import').disabled=false;}
  }catch(error){el('backup-status').textContent=error.message;}
});
el('backup-import').addEventListener('click',async()=>{
  if(!checked)return;el('backup-import').disabled=true;el('backup-file').disabled=true;
  el('backup-status').textContent='正在把原来的日子搬进来…';
  try{const result=await api('/api/import',checked);checked=null;el('backup-status').textContent=result.message;document.dispatchEvent(new Event('fridge:restored'));}
  catch(error){checked=null;el('backup-status').textContent=error.message+"保留备份文件，先核对冰箱里的东西再操作。";}
  finally{el('backup-file').disabled=false;}
});

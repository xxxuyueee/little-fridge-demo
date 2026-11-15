const el=id=>document.getElementById(id);
let checked=null;
async function api(path,body) {
  const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'暂时没完成。备份文件还在，请保留。');return result;
}
el('backup-open').addEventListener('click',async()=>{
  checked=null;el('backup-import').disabled=true;el('backup-file').value='';el('backup-status').textContent='';
  el('backup-dialog').showModal();
  try{const state=await api('/api/state');el('backup-mode').textContent=state.demo?'当前是体验版，服务重启会恢复示例。先下载完整备份，再调整服务。':'现在使用持久存储。继续保留独立备份，今后改版也更安心。';}
  catch(error){el('backup-status').textContent=error.message;}
});
el('backup-close').onclick=()=>el('backup-dialog').close();
el('backup-file').addEventListener('change',async()=>{
  checked=null;el('backup-import').disabled=true;const file=el('backup-file').files[0];if(!file)return;
  el('backup-status').textContent='正在检查，还没有写入冰箱…';
  try{
    if(file.size>1024*1024)throw new Error('文件超过 1 MB，请选择从冰箱导出的 JSON 备份。');
    let backup;try{backup=JSON.parse(await file.text());}catch{throw new Error('文件不是有效 JSON。请保留原文件，并确认下载的不是网页 HTML。');}
    const result=await api('/api/import/validate',{backup});
    const counts=`${result.counts.foods} 样食物、${result.counts.magnets} 枚冰箱贴、${result.counts.events} 条日记`;
    el('backup-status').textContent=result.canImport?`检查通过：${counts}。核对后点下面的按钮，才会写入。`:`检查通过：${counts}。当前不是全新的持久存储，暂不导入，也不会覆盖已有内容。`;
    if(result.canImport){checked={backup,sha256:result.sha256,expectedRevision:result.targetRevision};el('backup-import').disabled=false;}
  }catch(error){el('backup-status').textContent=error.message;}
});
el('backup-import').addEventListener('click',async()=>{
  if(!checked)return;el('backup-import').disabled=true;el('backup-file').disabled=true;
  el('backup-status').textContent='正在把原来的日子搬进来…';
  try{const result=await api('/api/import',checked);checked=null;el('backup-status').textContent=result.message;document.dispatchEvent(new Event('fridge:restored'));}
  catch(error){checked=null;el('backup-status').textContent=error.message+' 请保留备份文件，先核对冰箱当前内容后再操作。';}
  finally{el('backup-file').disabled=false;}
});

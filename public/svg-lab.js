import {samples} from './svg-lab-samples.js';
const $=id=>document.getElementById(id),pendingKey='fridge-svg-lab-pending-v1';
let config=null,current=null,pending=null,reference=null,active='milk',poll=null,sending=false,refURL=null,sequence=0;
try{pending=JSON.parse(sessionStorage.getItem(pendingKey));if(pending&&typeof pending.requestId!=='string')pending=null;}catch{}
const labels={milk:'牛奶盒',onion:'紫洋葱',shrimp:'生虾仁'},prompts={milk:'奶油色牛奶盒，鼠尾草绿配色，一个简单可爱的小牛图案，轻微明暗，温暖的棕色轮廓和贴纸白边。',onion:'一颗紫洋葱配一片切面，切面是连续的同心圈，柔和紫色、轻微明暗、温暖轮廓和奶油色贴纸边。',shrimp:'一只灰色调的去头留尾生虾仁，简单分节，弯曲自然，腹部和背部结构清楚，轻微明暗，奶油色贴纸边。'};
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
const money=units=>'$'+(units/1000).toFixed(3);
async function api(path,options={}){const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(r.status===401){location.assign('/login');throw Error('先开门。');}const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||'暂时没有读到试画结果。'),{status:r.status});return data;}
const post=(path,data)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function keep(value){if(value){sessionStorage.setItem(pendingKey,JSON.stringify(value));}else try{sessionStorage.removeItem(pendingKey);}catch{}pending=value;}
function error(e){$('error').textContent=e.message;}
function controls(){const locked=!!pending||sending;for(const id of ['name','prompt','model','match','reference'])$(id).disabled=locked;$('generate').disabled=!config?.ready||sending||current?.status==='preparing'||config?.priceMismatch;$('generate').textContent=sending?'正在生成…':pending?'继续确认本轮 ↗':'生成两版 ↗';$('new').hidden=!current||current.status==='preparing';$('new').disabled=sending||!!pending;$('sample').disabled=locked;document.querySelectorAll('[data-item]').forEach(b=>b.disabled=locked);$('pending-note').textContent=pending?'本轮编号已保留，网络中断后请继续确认同一轮。 ':'';estimate();}
function estimate(){const units={styles:50,standard:80,pro:120}[$('model').value]*2+(reference?5:0);$('cost').textContent='本轮预估上限：'+units+' units / '+money(units)+(reference?'；复用已保存风格时可能少 5 units':'');}
async function refreshConfig(){if(window.SVG_LAB_PREVIEW){config={ready:false};$('connection').textContent='本地示例预览 · 不连接 Recraft，不产生费用。';controls();return;}config=await api('/api/svg-lab/config');$('connection').textContent=config.message;if(config.ready)$('budget').textContent=`本页预算已计／预留 ${config.usedUnits} / ${config.budgetUnits} units · 剩余 ${money(config.remainingUnits)}`;renderHistory();controls();}
function renderHistory(){const host=$('history');host.replaceChildren();for(const row of config?.history||[]){const b=node('button',`${row.name} · ${row.status} · ${money(row.accountedUnits)}`);b.type='button';b.onclick=()=>readRound(row.id).catch(error);const div=node('div',undefined,'record');div.append(b);host.append(div);}if(!config?.history?.length)host.append(node('p','真实生成后的记录会保存在这里。','muted'));}
function sample(){clearTimeout(poll);sequence++;current={id:'demo',demo:true,input:{name:$('name').value||labels[active]},status:'ready',choice:null,images:samples[active].map((b64,slot)=>({slot,b64}))};render();}
function imageURL(image,download=false){return current.demo?'data:image/svg+xml;base64,'+image.b64:'/api/svg-lab/image?id='+encodeURIComponent(current.id)+'&slot='+image.slot+(download?'&download=1':'');}
function render(){
 $('empty').hidden=!!current;$('results').hidden=!current;if(!current){controls();return;}
 $('round-info').textContent=current.demo?'手写 SVG 示例 · 不代表 Recraft 表现':`${current.input.name} · ${current.status} · 本轮预留 ${money(current.reservedUnits)} · `+(current.reportedUnits===null?'实际账单未知，按预留计入预算':`Recraft 返回 ${current.reportedUnits} units`);
 $('cards').replaceChildren();$('result').textContent=current.demo?'先选喜欢的一版。':current.status==='preparing'?'正在生成，两分钟内会持续查看保存结果。':current.error||(!current.images.length?'本轮没有可显示的图片。':'可以比较、放大、选择并下载。');
 if(!current.demo&&current.status!=='preparing'){
 const recovery=node('div',undefined,'record'),check=node('button','重新检查已保存文件 · 不扣费');check.type='button';check.disabled=!current.sources?.length;
 const run=async files=>{check.disabled=true;try{current=await post('/api/svg-lab/recover',{id:current.id,...(files?{files}:{})});render();await refreshConfig();}catch(e){error(e);}finally{check.disabled=!current.sources?.length;}};
 check.onclick=()=>run();recovery.append(check);
 if(!current.sources?.length&&!current.images.length){
 recovery.append(node('p','旧版没有保留返回原文件。如能从 Recraft 下载 SVG，可在这里导入；不重新生成、不扣费。','muted'));
 const upload=node('input');upload.type='file';upload.accept='.svg,image/svg+xml';upload.multiple=true;upload.setAttribute('aria-label','导入这一轮的 SVG 原文件');upload.onchange=async()=>{
 const files=[...upload.files];if(!files.length)return;if(files.length>2||files.some(f=>f.size>2*1024*1024)){error(Error('最多两份 SVG，每份不超过 2 MB。'));return;}
 upload.disabled=true;try{const encoded=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('文件没有读完整。'));reader.readAsDataURL(file);})));await run(encoded);}catch(e){error(e);}finally{upload.disabled=false;}};recovery.append(upload);
 }
 if(current.sources?.some(s=>s.origin==='upload'))recovery.append(node('p','手动导入文件 · 未验证为 Recraft 原始返回。','muted'));
 $('cards').append(recovery);
 }
 for(const image of current.images){
 const card=node('article',undefined,'card'+(current.choice===image.slot?' chosen':'')),stage=node('div',undefined,'image-stage'),img=new Image();img.alt=current.input.name+' '+(image.slot?'B':'A');img.src=imageURL(image);img.onclick=()=>{const d=$('zoom');$('zoom-image').src=img.src;d.showModal();};stage.append(img);
 const actions=node('div',undefined,'actions'),choose=node('button','喜欢这一版'),download=node('a','下载 SVG');choose.type='button';choose.onclick=async()=>{choose.disabled=true;try{if(current.demo){current.choice=image.slot;render();$('result').textContent='已选择手写示例 '+(image.slot?'B':'A')+'，不代表模型比较结果。';}else{current=await post('/api/svg-lab/choose',{id:current.id,slot:image.slot});render();await refreshConfig();}}catch(e){error(e);choose.disabled=false;}};
 download.href=imageURL(image,true);download.download='fridge-art-'+(image.slot?'B':'A')+'.svg';actions.append(choose,download);card.append(node('span',image.slot?'B':'A','slot'),stage,actions);$('cards').append(card);
 }controls();
}
async function readRound(id){clearTimeout(poll);const ticket=++sequence,next=await api('/api/svg-lab/round?id='+encodeURIComponent(id));if(ticket!==sequence)return;current=next;if(pending?.requestId===id&&next.status!=='preparing')keep(null);render();await refreshConfig();if(next.status==='preparing')poll=setTimeout(()=>readRound(id).catch(error),3000);}
$('reference').onchange=async()=>{if(refURL)URL.revokeObjectURL(refURL);reference=null;const file=$('reference').files[0];if(!file){$('ref').hidden=true;estimate();return;}if(file.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){error(Error('请选择不超过 2 MB 的 PNG、JPEG 或 WebP。'));$('reference').value='';$('ref').hidden=true;estimate();return;}
 try{reference=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('参考图没有读完整。'));reader.readAsDataURL(file);});refURL=URL.createObjectURL(file);$('ref').src=refURL;$('ref').hidden=false;$('ref-status').textContent='生成时会把这张风格参考传给 Recraft。';}catch(e){error(e);}estimate();};
$('model').onchange=estimate;$('sample').onclick=sample;
document.querySelectorAll('[data-item]').forEach(b=>b.onclick=()=>{active=b.dataset.item;$('name').value=labels[active];$('prompt').value=prompts[active];});
$('generate').onclick=async()=>{
 if(sending)return;const args=pending||{requestId:crypto.randomUUID(),name:$('name').value,prompt:$('prompt').value,model:$('model').value,match:$('match').value,reference};
 if(!args.name.trim()||!args.prompt.trim()){error(Error('先填写物品名和描述。'));return;}if(args.model!=='standard'&&!args.reference){error(Error('Styles 模型需要一张风格参考图。'));return;}
 try{keep(args);}catch{error(Error('浏览器暂时不能保存本轮编号与参考图，请检查存储空间后重试；尚未请求模型。'));return;}
 sending=true;controls();$('error').textContent='';try{current=await post('/api/svg-lab/generate',args);if(current.status!=='preparing')keep(null);render();await refreshConfig();if(current.status==='preparing')poll=setTimeout(()=>readRound(current.id).catch(error),3000);}
 catch(e){error(e);if([400,409,429,503].includes(e.status))keep(null);}finally{sending=false;controls();}
};
$('new').onclick=()=>{clearTimeout(poll);sequence++;current=null;$('error').textContent='';render();};
async function boot(){if(pending){for(const key of ['name','prompt','model','match'])$(key).value=pending[key];reference=pending.reference;if(reference){$('ref').src=reference;$('ref').hidden=false;}}
 try{await refreshConfig();if(config.ready&&pending)try{await readRound(pending.requestId);}catch(e){if(e.status!==404)throw e;}}catch(e){error(e);}controls();}
$('close-zoom').onclick=()=>$('zoom').close();boot();


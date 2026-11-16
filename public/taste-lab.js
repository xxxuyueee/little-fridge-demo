const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const presets={
 eggs:{name:'番茄炒蛋',ingredients:'番茄、鸡蛋',seasoning:'盐、少量糖、食用油',method:'鸡蛋先炒软盛出，番茄炒出汁后合炒，趁热上桌。'},
 hotpot:{name:'麻辣火锅',ingredients:'牛肉片、豆腐、白菜',seasoning:'辣椒、花椒、盐、牛油',method:'在麻辣牛油锅底里涮熟，热着吃，不蘸额外蘸料。'},
 ice:{name:'椰子冰淇淋',ingredients:'椰奶、牛奶、奶油',seasoning:'糖',method:'搅打冷冻后挖成一小球，稍微回温，边缘开始变软。'}
};
const exampleTexts=[
 '热气里先闻到一点炒蛋的油香。入口时，番茄的酸味先散开，随后才透出柔和的甜。鸡蛋裹着薄薄的汁，咬下去是松软的，和番茄软熟的果肉贴在一起。咽下后，嘴里留着轻轻的咸鲜，还有一丝番茄的酸。',
 '番茄炒出的汁还热着，先碰到舌尖的是清楚的酸，少量糖把它的边缘收得柔和。鸡蛋蓬松而软，表面沾着汁，里面仍有淡淡的蛋香。两样一起咀嚼，酸甜和咸味慢慢合在一起，余味轻，不浓重。',
 '先是温热的番茄汁，酸里带着一点甜。鸡蛋比番茄更松、更轻，咬开时没有脆硬的边，柔软的蛋块之间都是汁水。盐让蛋香和番茄的味道更清楚，最后留下的是微酸、咸鲜和一点点油润。'
];
const preview=location.protocol==='file:'||globalThis.TASTE_PREVIEW===true;
let ready=false,busy=false,current=null,requestDraft=null,choosing=false;
function setDish(dish){for(const key of ['name','ingredients','seasoning','method'])$('dish-form').elements.namedItem(key).value=dish[key];}
function dishValues(){return Object.fromEntries(new FormData($('dish-form')));}
function showError(message){$('form-error').textContent=message;}
function setBusy(value){busy=value;$('generate').disabled=value||!ready;$('generate').firstElementChild.textContent=value?'正在准备这一桌…':'端上来尝尝';$('dish-form').setAttribute('aria-busy',String(value));for(const el of $('dish-form').querySelectorAll('input,textarea'))el.disabled=value;for(const b of document.querySelectorAll('[data-preset]'))b.disabled=value;$('sample').disabled=value;}
async function api(path,data){
 const response=await fetch('/api/taste-lab/'+path,{method:data?'POST':'GET',credentials:'same-origin',headers:data?{'Content-Type':'application/json'}:{},...(data?{body:JSON.stringify(data)}:{})});
 if(response.status===401){ready=false;setBusy(false);throw Error('先回冰箱开门，再从页面底部进入餐桌试吃。');}
 let result;try{result=await response.json();}catch{throw Error('暂时没连上，请稍后从下面的记录查看；不要反复新建试吃。');}
 if(!response.ok)throw Error(result.error||'这一桌暂时没做好，稍后再看看。');return result;
}
async function refreshConfig(){
 if(preview){$('connection').textContent='独立流程预览 · 下方是手写示例，不调用模型、不保存，也没有真实耗时或费用。';return;}
 const config=await api('config');ready=config.ready;
 $('connection').textContent=ready?`餐桌准备好了 · 本次会让 ${config.configuredCount} 家模型各写一份，匿名端上来。`:config.message;
 $('quota').textContent=ready?`今天已用 ${config.usedCalls} / ${config.dailyLimit} 次模型调用。每桌 ${config.configuredCount} 次；失败或超时也计入，UTC 零点重置。`:'';
 $('generate').disabled=busy||!ready;
 const history=$('history');history.replaceChildren();
 for(const row of config.history||[]){const button=document.createElement('button');button.type='button';button.textContent=row.name;const meta=document.createElement('span');meta.textContent=new Date(row.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' · '+(row.status==='interrupted'?'上次中断':row.status==='running'?'准备中':row.revealed?'已揭晓':'待试吃');button.append(meta);button.onclick=async()=>{if(busy)return;try{renderRound(await api('round?id='+encodeURIComponent(row.id)));}catch(error){showError(error.message);}};history.append(button);}
 if(!history.childNodes.length){const p=document.createElement('p');p.className='helper';p.textContent='正式试吃会单独保存最近 30 桌，示例不保存。';history.append(p);}
}
function money(value){return typeof value==='number'?'$'+value.toFixed(6):'未取得用量，费用未知';}
function renderRound(round){
 current=round;$('copy-status').textContent='';$('cards').replaceChildren();$('result').hidden=true;
 $('tasting-title').textContent=round.dish.name;$('round-badge').hidden=false;$('round-badge').textContent=round.sample?'手写示例':round.revealed?'已揭晓':'盲尝中';
 $('tasting-status').hidden=round.status==='complete';
 $('tasting-status').textContent=round.status==='interrupted'?'上次试吃在重启时中断了。不会自动重试或重复计费；如需再试，请主动开始新一轮。':'这一桌还在准备。稍后点下面的记录查看，不需要重新上菜。';
 for(const entry of round.entries){
  const card=document.createElement('article');card.className='taste-card'+(round.choice===entry.id?' chosen':'');
  card.innerHTML=`<div class="card-top"><span class="card-letter">${esc(entry.slot)}</span><span class="card-label">${round.revealed?esc(entry.label):'先尝，再揭晓'}</span></div><p class="taste-writing"></p>`;
  card.querySelector('.taste-writing').textContent=entry.status==='ok'?entry.text:(round.revealed?entry.diagnostic?.message||entry.error:entry.error);
  if(round.revealed&&entry.diagnostic){const detail=document.createElement('p');detail.className='metrics';detail.textContent=[entry.diagnostic.httpStatus?'HTTP '+entry.diagnostic.httpStatus:'',entry.diagnostic.code||''].filter(Boolean).join(' · ');card.append(detail);}
  if(round.revealed){
   const meta=document.createElement('p');meta.className='metrics';
   meta.textContent=round.sample?'手写示例 · 不代表任何模型表现':`${entry.model} · 完整响应 ${((entry.durationMs||0)/1000).toFixed(1)} 秒 · `+(entry.usage?`输入 ${entry.usage.inputTokens} / 输出 ${entry.usage.outputTokens} tokens · 估算 ${money(entry.estimatedCostUsd)}`:'未取得用量，费用未知');card.append(meta);
   if(round.choice===entry.id){const selected=document.createElement('p');selected.className='helper';selected.textContent='✓ 你选了这一口';card.append(selected);}
  }else if(entry.status==='ok'){
   const choose=document.createElement('button');choose.type='button';choose.textContent='这份更像吃到了 · 揭晓';choose.onclick=()=>chooseEntry(entry.id);card.append(choose);
  }
  $('cards').append(card);
 }
 if(round.revealed){
  $('result').hidden=false;const winner=round.entries.find(e=>e.id===round.choice);
  $('result').textContent=round.sample?'这一桌是手写示例，只用来体验比较和揭晓流程。正式结果需要配置 API Key 后实际生成。':`${round.choice==='none'?'这一桌没有选出喜欢的一份。':'这一桌，你更喜欢 '+(winner?.label||'这份')+' 的描写。'}\n耗时是后端发出请求到收到完整响应的时间。费用按返回用量和参考单价估算，未计入用量未知的失败请求；实际账单以上游平台为准。`;
 }
 $('round-actions').hidden=round.status!=='complete';$('skip').hidden=round.revealed;
 $('copy').disabled=!round.entries.some(e=>e.status==='ok');
 if(round.status==='complete'&&!round.entries.some(e=>e.status==='ok')){$('tasting-status').hidden=false;$('tasting-status').textContent='这一桌没能端上来。请检查平台余额、模型权限和 API 配置；不会自动重试。';}
}
async function chooseEntry(id){
 if(choosing||busy||!current)return;choosing=true;const round=current;
 for(const b of $('cards').querySelectorAll('button'))b.disabled=true;
 try{const updated=round.sample?{...round,choice:id,revealed:true,entries:round.entries.map(e=>({...e,label:'手写示例 '+e.slot}))}:await api('choose',{id:round.id,choice:id});if(current===round)renderRound(updated);if(!round.sample)await refreshConfig();}
 catch(error){showError(error.message);if(current===round)renderRound(round);}finally{choosing=false;}
}
$('dish-form').addEventListener('submit',async event=>{
 event.preventDefault();if(busy||choosing||!ready)return;showError('');
 const dish=dishValues(),signature=JSON.stringify(dish);
 if(!requestDraft||requestDraft.signature!==signature)requestDraft={signature,id:crypto.randomUUID()};
 const id=requestDraft.id;setBusy(true);$('tasting-status').hidden=false;$('tasting-status').textContent='同一份资料正在交给几位写作者。这一轮不会自动重试。';
 try{
  const round=await api('compare',{requestId:id,...dish});renderRound(round);
  if(round.status==='complete'||round.status==='interrupted')requestDraft=null;
 }catch(error){showError(error.message+' 如果网络中断，使用同一份资料再次点击会先找回这一桌。');}
 finally{setBusy(false);try{await refreshConfig();}catch{/* keep the original error visible */}}
});
for(const button of document.querySelectorAll('[data-preset]'))button.onclick=()=>{if(!busy)setDish(presets[button.dataset.preset]);};
$('sample').onclick=()=>{
 if(busy||choosing)return;setDish(presets.eggs);showError('');
 renderRound({id:'sample',sample:true,at:new Date().toISOString(),dish:presets.eggs,status:'complete',revealed:false,choice:null,promptVersion:'handwritten-example',entries:exampleTexts.map((text,i)=>({id:'sample-'+i,slot:String.fromCharCode(65+i),status:'ok',text}))});
};
function report(){return {format:'little-fridge-taste-comparison',version:1,exportedAt:new Date().toISOString(),round:current};}
$('skip').onclick=()=>chooseEntry('none');
$('export').onclick=()=>{if(!current)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fridge-taste-'+current.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('copy').onclick=async()=>{
 if(!current)return;const dish=current.dish;
 const text=`餐桌试吃${current.sample?'（手写示例，非模型实测）':''}\n${dish.name}\n食材：${dish.ingredients}\n调味：${dish.seasoning}\n做法：${dish.method||'未填写'}\n\n`+current.entries.filter(e=>e.status==='ok').map(e=>`${e.slot}${current.revealed?' · '+e.label:''}\n${e.text}`).join('\n\n')+'\n\n这些是感官描写，请读一读，告诉我哪一份最有吃到的感觉。';
 try{await navigator.clipboard.writeText(text);$('copy-status').textContent='复制好了，可以带给涧尝尝。';}
 catch{const box=document.createElement('textarea');box.readOnly=true;box.value=text;box.setAttribute('aria-label','可复制的试吃内容');$('copy-status').replaceChildren(box);box.focus();box.select();}
};
setDish(presets.eggs);
try{await refreshConfig();}catch(error){$('connection').textContent=error.message;}
if(preview)$('sample').click();

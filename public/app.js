import { noteCharacters, noteWritingError, fitNote } from './note-policy.js';
import { foodIcon, magnetIcon, FOOD_ICONS } from './icons.js';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ZONES={freezer:'小冷冻',top:'上层',middle:'下层',drawer:'抽屉',door:'门架'};
const FOOD_LABELS={milk:'牛奶',eggs:'鸡蛋',apple:'苹果',carrot:'胡萝卜',bread:'面包',cheese:'奶酪',jar:'小罐子',cake:'蛋糕',bottle:'瓶子',fish:'鱼',icecream:'冰淇淋',strawberry:'草莓'};
const STYLES={note:'小纸条',flower:'一朵花',heart:'一颗心',ticket:'票根',photo:'一张照片',star:'小星星',letter:'一封信'};
let state={foods:[],magnets:[],events:[],revision:-1},view='outside',selected=null,drag=null,ignoreClickUntil=0,editor=null,toastTimer;
function toast(message){$('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),3500);}
async function request(path,body){
 const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
 if(response.status===401){location.assign('/login');throw new Error('太久了，重新开一下门。');}
 const data=await response.json();if(!response.ok)throw new Error(data.error||'没存上，再试一次。');return data;
}
async function refresh(force=false){
 try{const next=await request('/api/state');$('connection').textContent=next.demo?(next.preview?'本地体验版 · 随便玩':'到家了 · 体验冰箱'):'到家了 · 我们的冰箱';$('demo-banner').hidden=!next.demo;$('logout').hidden=!!next.preview;if($('backup-open'))$('backup-open').hidden=!!next.preview;
 if(next.demo)$('demo-banner').textContent=next.preview?'你正在看本地体验版 · 不连正式冰箱，刷新会重置，随便玩。':'这是一台共享的体验冰箱 · 改动会同步，服务重启后恢复示例。别放重要的东西。';
 if(!drag&&(force||next.revision!==state.revision)){state=next;render();}}
 catch(error){$('connection').textContent='暂时断了，等一下';if(force)toast(error.message);}
}
async function act(tool,args){const result=await request('/api/action',{tool,args});await refresh(true);toast(result.message);return result;}
function timeAgo(at){const minutes=Math.max(0,Math.floor((Date.now()-new Date(at))/60000));if(minutes<1)return '刚刚';if(minutes<60)return `${minutes}分钟前`;if(minutes<1440)return `${Math.floor(minutes/60)}小时前`;return new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric'}).format(new Date(at));}
function magnetContents(m){
 if(m.style==='note')return `<span class="note-text">${esc(m.text||m.label)}</span>`;
 if(m.style==='ticket')return `<span class="ticket-label">${esc(m.text||'GOOD DAYS CLUB')}</span><span class="ticket-text">${esc(m.label)}</span>`;
 return `${magnetIcon(m.style)}<span class="art-label">${esc(m.label)}</span>`;
}
function fitDoorNotes(){
 for(const paper of document.querySelectorAll('.magnet.note'))paper.dataset.overflow=String(!fitNote(paper.querySelector('.note-text')));
}
document.fonts.ready.then(fitDoorNotes);
document.fonts.addEventListener('loadingdone',fitDoorNotes);
window.addEventListener('resize',fitDoorNotes);
function editorNoteState(){
 if(!editor)return null;
 const original=state.magnets.find(m=>m.id===editor.id);
 const style=editor.kind==='magnet'?editor.style:editor.kind==='note'?original?.style:null;
 const input=$(editor.kind==='magnet'?'m-text':'n-text'),label=$(editor.kind==='magnet'?'m-label':'n-label');
 if(style!=='note'||!input||!label)return null;
 const writing=input.value.trim()||label.value.trim();
 const unchanged=original&&(original.text||original.label)===writing;
 return {writing,error:unchanged?'':noteWritingError(writing),unchanged};
}
function updateNoteBudget(){
 let hint=$('note-budget');
 if(!hint){hint=document.createElement('p');hint.id='note-budget';hint.className='note-budget';hint.setAttribute('aria-live','polite');$('editor-fields').append(hint);}
 const note=editorNoteState();hint.hidden=!note;
 if(note){hint.textContent=`${noteCharacters(note.writing).length} / 40 字 · `+(note.error|| (note.unchanged&&noteWritingError(note.writing)?'旧便签全文保留；改写时请精简到 40 字并减少换行。':'纸张固定，字号会在 14–12 px 之间自动调整。'));hint.classList.toggle('warning',!!note.error);}
}
$('editor-fields').addEventListener('input',updateNoteBudget);
function render(){
 $('food-count').textContent=state.foods.length;$('magnet-count').textContent=state.magnets.length;
 $('inventory-count').textContent=view==='outside'?`${String(state.magnets.length).padStart(2,'0')} LITTLE THINGS`:`${String(state.foods.length).padStart(2,'0')} GOOD THINGS`;
 $('magnets').innerHTML=state.magnets.map(m=>`<button class="magnet ${['note','ticket'].includes(m.style)?m.style:'art'}" style="--x:${m.x};--y:${m.y};--r:${m.rotation}deg" data-magnet="${esc(m.id)}" data-note-author="${m.textAuthor==='human'?'human':m.textAuthor==='agent'?'agent':'unknown'}" aria-label="${esc(m.label)}${m.text?'：'+esc(m.text):''}" title="${esc(m.label)}">${magnetContents(m)}</button>`).join('');
 fitDoorNotes();
 $('interior').innerHTML=Object.entries(ZONES).map(([zone,label])=>{
  const items=state.foods.filter(f=>f.zone===zone),limit=zone==='door'?3:zone==='freezer'?3:3;
  return `<section class="zone" data-zone="${zone}" aria-label="${label}"><span class="zone-label">${label}</span>${items.slice(0,limit).map(f=>`<button class="food ${selected?.id===f.id?'selected':''}" data-food="${esc(f.id)}" aria-label="${esc(f.name)}，${f.quantity}${esc(f.unit)}，${f.kind==='real'?'现实的':'想象的'}" title="${esc(f.name)}">${foodIcon(f.icon)}<span class="qty">${f.quantity}</span><span class="food-name">${esc(f.name)}</span></button>`).join('')}${!items.length?`<button class="zone-empty" data-add-zone="${zone}" aria-label="向${label}添加食物">＋</button>`:''}${items.length>limit?`<button class="zone-extra" data-show-zone="${zone}">＋${items.length-limit}</button>`:''}</section>`;
 }).join('');
 $('events').innerHTML=state.events.length?state.events.slice(-8).reverse().map(e=>`<article class="event"><p><span class="who">${e.actor==='human'?'樾':e.actor==='agent'?'涧':'小冰箱'}</span> · ${esc(e.text)}</p><time datetime="${esc(e.at)}" title="${esc(new Date(e.at).toLocaleString())}">${timeAgo(e.at)}</time></article>`).join(''):'<p class="empty-events">还什么都没有。<br>放进第一样东西，日子就开始了。</p>';
 renderSelection();
}
function setView(next){
 view=next;$('fridge').classList.toggle('open',view==='inside');
 for(const side of ['outside','inside']){$(`${side}-tab`).classList.toggle('active',side===view);$(`${side}-tab`).setAttribute('aria-pressed',String(side===view));}
 // Keep the hidden side out of the keyboard and assistive-technology navigation.
 $('door-skin').inert=view==='inside';$('interior').inert=view==='outside';
 $('add-primary').innerHTML=view==='outside'?'<span>＋</span> 贴一个':'<span>＋</span> 放进去';
 $('stage-caption').textContent=view==='outside'?'拖到你喜欢的位置。歪一点也好看。':'点一下，看看还剩多少。';
 $('stage-hint').textContent=view==='outside'?'想说的话，贴在门上就好。':'真的假的都算。好好吃饭最重要。';
 $('side-title').textContent=view==='outside'?'门上的日子':'打开门看看';
 $('side-copy').innerHTML=view==='outside'?'票根、纸条、一朵小花。<br>贴上去的不会掉，除非你自己摘。':'留给你的、留给我的、还舍不得吃的。<br>每一样都有人惦记。';
 selected=null;render();
}
function renderSelection(){
 const element=$('selection');if(!selected){element.innerHTML='';return;}
 if(selected.kind==='zone'){
  element.innerHTML=`<h3>${esc(ZONES[selected.id])}</h3><div class="empty-zone-list">${state.foods.filter(f=>f.zone===selected.id).map(f=>`<button data-food="${esc(f.id)}">${esc(f.name)} · ${f.quantity}${esc(f.unit)} ↗</button>`).join('')}</div>`;return;
 }
 const item=(selected.kind==='food'?state.foods:state.magnets).find(row=>row.id===selected.id);
 if(!item){selected=null;element.innerHTML='';return;}
 if(selected.kind==='food'){
  const today=new Date().toLocaleDateString('sv-SE');const expired=item.expiresOn&&item.expiresOn<today;
  element.innerHTML=`<div class="selected-header"><div class="selected-icon">${foodIcon(item.icon)}</div><div><h3>${esc(item.name)}</h3><span class="badge ${item.kind==='real'?'real':''}">${item.kind==='real'?'现实的':'想象的'}</span></div></div>${item.note?`<p class="selected-note">${esc(item.note)}</p>`:''}<p class="selected-meta">还有 ${item.quantity}${esc(item.unit)}${item.expiresOn?`<br><span class="${expired?'warning':''}">${expired?'过了 '+esc(item.expiresOn)+' 了，看看还好不好':'记一下：'+esc(item.expiresOn)+' 之前'}</span>`:''}</p><label for="move-zone">放在</label><select id="move-zone">${Object.entries(ZONES).map(([key,label])=>`<option value="${key}" ${key===item.zone?'selected':''}>${label}</option>`).join('')}</select><div class="selected-actions"><button class="small-button" data-take="eat">吃一口</button><button class="small-button" data-take="take">拿出来</button><button class="small-button" data-clear-selection>收好</button></div>`;
 }else{
  element.innerHTML=`<div class="selected-header"><div class="selected-icon">${magnetIcon(item.style)}</div><div><h3>${esc(item.label)}</h3><span class="badge">${esc(STYLES[item.style])}</span></div></div>${item.text?`<p class="selected-note">${esc(item.text)}</p>`:'<p class="selected-note">什么都没写。但贴在这里，就够了。</p>'}${item.style==='note'?`<label for="note-author">字迹作者</label><select id="note-author">${!item.textAuthor?'<option value="" selected disabled>旧便签还没有标记</option>':''}<option value="human" ${item.textAuthor==='human'?'selected':''}>樾 · A 小赖字体</option><option value="agent" ${item.textAuthor==='agent'?'selected':''}>涧 · B 悠哉字体</option></select>${!item.textAuthor?'<p class="helper">旧便签没有作者记录，可以在这里补选。只挪位置不会改变字迹。</p>':''}`:''}<div class="selected-actions"><button class="small-button" data-edit-note>写点什么</button><button class="small-button" data-rotate>转一转</button><button class="small-button danger" data-remove-magnet>摘下来</button><button class="small-button" data-clear-selection>收好</button></div>`;
 }
}
function openEditor(kind,{zone='top',id,action='take'}={}){
 const item=id?(kind==='take'?state.foods:state.magnets).find(row=>row.id===id):null;
 editor={kind,id,action,icon:'milk',style:'note'};
 $('form-error').textContent='';$('save-editor').disabled=false;
 if(kind==='food'){
  $('editor-title').textContent='放点什么进去';
  $('editor-fields').innerHTML=`<label>长什么样</label><div class="icon-picker">${FOOD_ICONS.map((icon,i)=>`<button type="button" class="icon-choice ${i===0?'selected':''}" data-icon="${icon}" aria-label="${esc(FOOD_LABELS[icon])}" aria-pressed="${i===0}">${foodIcon(icon)}</button>`).join('')}</div><label for="f-name">叫什么名字</label><input id="f-name" name="name" placeholder="比如：明天早上的煎蛋" maxlength="60" required><div class="field-row"><div><label for="f-qty">多少</label><input id="f-qty" name="quantity" type="number" min="0.001" max="1000000" step="any" value="1" required></div><div><label for="f-unit">单位</label><input id="f-unit" name="unit" value="瓶" maxlength="12" required></div></div><div class="field-row"><div><label for="f-zone">放哪里</label><select id="f-zone" name="zone">${Object.entries(ZONES).map(([key,label])=>`<option value="${key}" ${key===zone?'selected':''}>${label}</option>`).join('')}</select></div><div><label for="f-kind">真的还是想的</label><select id="f-kind" name="kind"><option value="imagined">想象的 · 给你过日子</option><option value="real">现实的 · 帮你记着</option></select></div></div><label for="f-date">记一下日期 <span class="helper">（可以不填）</span></label><input id="f-date" name="expiresOn" type="date"><label for="f-note">说一句 <span class="helper">（可以不填）</span></label><textarea id="f-note" name="note" maxlength="240" placeholder="比如：记得先热一下。"></textarea>`;
 }else if(kind==='magnet'){
  $('editor-title').textContent='贴一个在门上';
  $('editor-fields').innerHTML=`<label>选一个</label><div class="style-picker">${Object.entries(STYLES).map(([style,label],i)=>`<button type="button" class="style-choice ${i===0?'selected':''}" data-style="${style}" aria-pressed="${i===0}">${label}</button>`).join('')}</div><label for="m-label">叫什么</label><input id="m-label" name="label" maxlength="40" placeholder="比如：周末去买菜" required><label for="m-text">想写点什么吗 <span class="helper">（可以不写）</span></label><textarea id="m-text" name="text" maxlength="160" placeholder="你写的，我也看得到。"></textarea><p class="helper">贴上去以后可以随便拖。</p>`;
 }else if(kind==='note'){
  if(!item)return;
  $('editor-title').textContent='给我留句话';
  $('editor-fields').innerHTML=`<label for="n-label">名字</label><input id="n-label" name="label" value="${esc(item.label)}" maxlength="40" required><label for="n-text">写在上面的</label><textarea id="n-text" name="text" maxlength="160">${esc(item.text)}</textarea>`;
 }else if(kind==='remove'){
  if(!item)return;
  $('editor-title').textContent='要摘下来吗？';
  $('editor-fields').innerHTML=`<p class="selected-note">${esc(item.label)}${item.text?'<br>'+esc(item.text):''}</p><p class="helper">摘了就不在门上了。不过记录还在的。</p>`;
 }else{
  if(!item)return;
  $('editor-title').textContent=action==='eat'?'吃多少？':'要拿出来吗？';
  $('editor-fields').innerHTML=`<p class="selected-note">${esc(item.name)} · 还有 ${item.quantity}${esc(item.unit)}</p><label for="t-qty">这次${action==='eat'?'吃':'拿'} ${esc(item.unit)}</label><input id="t-qty" name="quantity" type="number" min="0.001" max="${item.quantity}" step="any" value="${Math.min(item.quantity,1)}" required>${item.kind==='real'?'<p class="helper">会更新你的库存记录。</p>':''}`;
 }
 $('save-editor').textContent=kind==='remove'?'摘下来':kind==='take'?(action==='eat'?'吃掉了 ✓':'拿好了 ✓'):'放进去 ↗';
 updateNoteBudget();
 $('editor').showModal();
}
$('editor-fields').addEventListener('click',event=>{
 const icon=event.target.closest('[data-icon]');if(icon){editor.icon=icon.dataset.icon;for(const button of document.querySelectorAll('[data-icon]')){button.classList.toggle('selected',button===icon);button.setAttribute('aria-pressed',String(button===icon));}}
 const style=event.target.closest('[data-style]');if(style){editor.style=style.dataset.style;for(const button of document.querySelectorAll('[data-style]')){button.classList.toggle('selected',button===style);button.setAttribute('aria-pressed',String(button===style));}updateNoteBudget();}
});
$('editor-form').addEventListener('invalid',()=>{$('form-error').textContent='有地方填得不对，看看再试。';},true);
$('editor-form').addEventListener('submit',async event=>{
 event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));$('save-editor').disabled=true;$('form-error').textContent='';
 try{
  const note=editorNoteState();if(note?.error)throw new Error(note.error);
  if(editor.kind==='food')await act('fridge_store_food',{...values,quantity:Number(values.quantity),icon:editor.icon});
  else if(editor.kind==='magnet')await act('fridge_place_magnet',{...values,style:editor.style,x:.35+Math.random()*.3,y:.28+Math.random()*.45,rotation:Math.round(Math.random()*16-8)});
  else if(editor.kind==='note')await act('fridge_write_note',{id:editor.id,...values});
  else if(editor.kind==='remove'){await act('fridge_remove_magnet',{id:editor.id});selected=null;renderSelection();}
  else await act('fridge_take_food',{id:editor.id,quantity:Number(values.quantity),action:editor.action});
  $('editor').close();editor=null;
 }catch(error){$('form-error').textContent=error.message||'有地方填得不对，看看再试。';}finally{$('save-editor').disabled=false;}
});
$('close-editor').onclick=()=>$('editor').close();
$('editor').addEventListener('click',event=>{if(event.target===$('editor')){const r=$('editor').getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)$('editor').close();}});
$('outside-tab').onclick=()=>setView('outside');$('inside-tab').onclick=()=>setView('inside');
$('add-primary').onclick=()=>openEditor(view==='outside'?'magnet':'food');
document.addEventListener('click',async event=>{
 const food=event.target.closest('[data-food]');if(food){selected={kind:'food',id:food.dataset.food};renderSelection();return;}
 const magnet=event.target.closest('[data-magnet]');if(magnet){if(Date.now()<ignoreClickUntil)return;selected={kind:'magnet',id:magnet.dataset.magnet};renderSelection();return;}
 const add=event.target.closest('[data-add-zone]');if(add){openEditor('food',{zone:add.dataset.addZone});return;}
 const zone=event.target.closest('[data-show-zone]');if(zone){selected={kind:'zone',id:zone.dataset.showZone};renderSelection();return;}
 const take=event.target.closest('[data-take]');if(take){openEditor('take',{id:selected.id,action:take.dataset.take});return;}
 if(event.target.closest('[data-edit-note]')){openEditor('note',{id:selected.id});return;}
 if(event.target.closest('[data-remove-magnet]')){openEditor('remove',{id:selected.id});return;}
 if(event.target.closest('[data-clear-selection]')){selected=null;renderSelection();return;}
 if(event.target.closest('[data-rotate]')){const item=state.magnets.find(row=>row.id===selected.id);try{await act('fridge_move_magnet',{id:item.id,x:item.x,y:item.y,rotation:item.rotation>=20?-20:item.rotation+5});}catch(error){toast(error.message);}}
});
$('selection').addEventListener('change',async event=>{
 if(event.target.id==='note-author'&&selected){
  try{const result=await request('/api/note-author',{id:selected.id,author:event.target.value,expectedRevision:state.revision});await refresh(true);toast(result.message);}catch(error){toast(error.message);await refresh(true);}return;
 }
 if(event.target.id==='move-zone'&&selected){try{await act('fridge_move_food',{id:selected.id,zone:event.target.value});}catch(error){toast(error.message);await refresh(true);}}});
$('magnets').addEventListener('pointerdown',event=>{
 const button=event.target.closest('[data-magnet]');if(!button||event.button!==0)return;
 const item=state.magnets.find(row=>row.id===button.dataset.magnet);const bounds=$('magnets').getBoundingClientRect();
 drag={button,item,pointer:event.pointerId,startX:event.clientX,startY:event.clientY,x:item.x,y:item.y,bounds,moved:false};button.setPointerCapture(event.pointerId);
});
$('magnets').addEventListener('pointermove',event=>{
 if(!drag||drag.pointer!==event.pointerId)return;
 const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
 if(!drag.moved&&Math.hypot(dx,dy)<4)return;
 drag.moved=true;drag.button.classList.add('dragging');
 drag.x=Math.max(.12,Math.min(.88,drag.item.x+dx/drag.bounds.width));drag.y=Math.max(.12,Math.min(.88,drag.item.y+dy/drag.bounds.height));
 drag.button.style.setProperty('--x',drag.x);drag.button.style.setProperty('--y',drag.y);
});
async function finishDrag(event){
 if(!drag||event.pointerId!==drag.pointer)return;
 const done=drag;drag=null;done.button.classList.remove('dragging');
 if(event.type==='pointercancel'){render();return;}
 if(done.moved){ignoreClickUntil=Date.now()+500;selected={kind:'magnet',id:done.item.id};try{await act('fridge_move_magnet',{id:done.item.id,x:Math.round(done.x*1000)/1000,y:Math.round(done.y*1000)/1000});}catch(error){toast(error.message);render();}}
}
$('magnets').addEventListener('pointerup',finishDrag);$('magnets').addEventListener('pointercancel',finishDrag);
$('logout').onclick=async()=>{try{await request('/api/logout',{});location.assign('/login');}catch(error){toast(error.message);}};
$('interior').inert=true;
if(location.hash==='#inside')setView('inside');
window.addEventListener('hashchange',()=>{if(location.hash==='#inside')setView('inside');});
await refresh(true);setInterval(()=>{if(!document.hidden&&!drag)refresh();},4000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});

document.addEventListener('fridge:restored',()=>refresh(true));



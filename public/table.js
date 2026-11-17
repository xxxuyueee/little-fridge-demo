const $=id=>document.getElementById(id),form=$('dish-form');
let snapshot=null,viewId=null,ready=false,sending=false,timer=null,pending=null;
let refreshToken=0;const commentDrafts=new Map();
const pendingKey='little-fridge-table-pending-v1';
try{pending=JSON.parse(sessionStorage.getItem(pendingKey));if(pending&&typeof pending.requestId!=='string')pending=null;}catch{}
const names={human:'樾',agent:'涧'};
function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
async function api(path,options={}){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(response.status===401){location.href='/login';throw Error('先开门。');}const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'暂时没存上，再看看餐桌。'),{status:response.status});return data;}
async function action(tool,args){if(window.TABLE_PREVIEW)throw Error('这是本地预览，不调用模型或修改正式餐桌。');return api('/api/table/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tool,args})});}
function keepPending(value){pending=value;try{if(value)sessionStorage.setItem(pendingKey,JSON.stringify(value));else sessionStorage.removeItem(pendingKey);}catch{}}
function controls(){
 for(const input of form.querySelectorAll('input,textarea'))input.readOnly=!!pending||sending;
 $('serve').disabled=!ready||sending||!!snapshot?.meal?.dishes.some(d=>d.status==='preparing');
 $('serve').textContent=sending?'正在端菜…':pending?'继续确认这道菜 ↗':'端上桌 ↗';
 $('pending').textContent=pending?'已保留本次上菜编号。连接中断后继续确认会沿用同一编号，避免重复生成。':'';
 $('clear').disabled=!ready||sending||!!viewId||!snapshot?.meal||snapshot.meal.dishes.some(d=>d.status==='preparing');
}
function render(){
 const meal=snapshot?.meal,host=$('dishes');host.replaceChildren();$('meal-title').textContent=viewId?'那一顿饭，还记得。':'给你留了位置。';
 $('quota').textContent=snapshot?`今日已生成 ${snapshot.usedCalls} / ${snapshot.dailyLimit} 道 · 按 UTC 日期重置`:'';
 if(!meal?.dishes.length)host.append(el('p','桌上还空着。端一道你想一起吃的菜吧。','empty'));
 for(const dish of meal?.dishes||[]){
 const card=el('article',undefined,'dish');card.append(el('div',`${names[dish.actor]}端上来 · ${new Date(dish.at).toLocaleString()}`,'dish-meta'),el('h3',dish.input.name));
 const details=el('details'),summary=el('summary','这道菜怎么做的');details.append(summary,el('p',`食材：${dish.input.ingredients}\n调味：${dish.input.seasoning}${dish.input.method?'\n做法与口感：'+dish.input.method:''}`,'recipe'));card.append(details);
 if(dish.status==='ready'){
 card.append(el('p',dish.text,'sensory'));const taste=el('button',dish.tastedBy.includes('human')?'再尝一口':'尝一口');taste.type='button';taste.onclick=async()=>{taste.disabled=true;try{await action('table_taste',{id:dish.id});await refresh();}catch(e){$('error').textContent=e.message;taste.disabled=false;}};card.append(taste,el('p',dish.tastedBy.length?dish.tastedBy.map(a=>names[a]).join('、')+'已经尝过。':'等你们来尝。','helper'));
 }else card.append(el('p',dish.status==='preparing'?'正在把味道写下来…':dish.status==='interrupted'?'上次准备被重启打断，未自动重试。需要重新生成时，请作为一道新菜端上来。':dish.error||'这道菜暂时没做好。','helper'));
 const comments=el('div',undefined,'comments');for(const c of dish.comments){const line=el('p',undefined,'comment');line.append(el('strong',names[c.actor]+'：'),document.createTextNode(c.text));comments.append(line);}
 const cf=el('form',undefined,'comment-form'),label=el('label','留一句自己的感受'),input=el('textarea');input.required=true;input.maxLength=600;input.setAttribute('aria-label','给'+dish.input.name+'留言');input.value=commentDrafts.get(dish.id)||'';input.oninput=()=>commentDrafts.set(dish.id,input.value);label.append(input);const submit=el('button','留在这里');submit.type='submit';cf.append(label,submit);const commentId=window.TABLE_PREVIEW?'preview-only':crypto.randomUUID();if(window.TABLE_PREVIEW){submit.disabled=true;input.disabled=true;tasteDisable(card);}
 cf.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{await action('table_comment',{id:dish.id,requestId:commentId,text:input.value});commentDrafts.delete(dish.id);await refresh();}catch(error){$('error').textContent=error.message;submit.disabled=false;}};comments.append(cf);card.append(comments);host.append(card);
 }
 $('history').replaceChildren();for(const m of snapshot?.journal||[]){const b=el('button',`${new Date(m.at).toLocaleDateString()} · ${m.dishes.map(d=>d.name).join('、')}${m.status==='open'?' · 当前这一餐':''}`);b.type='button';b.onclick=()=>{viewId=m.status==='open'?null:m.id;refresh().catch(showError);};$('history').append(b);}if(!snapshot?.journal?.length)$('history').append(el('p','端上第一道菜，就会自动记在这里。不用等收桌。','helper'));

 controls();
}
function tasteDisable(card){for(const b of card.querySelectorAll('button'))b.disabled=true;}
function showError(e){$('error').textContent=e.message;$('connection').textContent='连接暂时断了，当前显示的是上次读取的餐桌。';}
async function refresh(){
 clearTimeout(timer);if(window.TABLE_PREVIEW){snapshot=structuredClone(window.TABLE_PREVIEW);render();return;}
 const requestedView=viewId,token=++refreshToken;const next=await api('/api/table/state'+(viewId?'?mealId='+encodeURIComponent(viewId):''));if(token!==refreshToken||viewId!==requestedView)return;snapshot=next;$('connection').textContent='餐桌已同步 · '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
 if(pending){const dish=snapshot.meal?.dishes.find(d=>d.id===pending.requestId);if(dish&&dish.status!=='preparing'){keepPending(null);form.reset();}}
 render();if(snapshot.meal?.dishes.some(d=>d.status==='preparing'))timer=setTimeout(()=>refresh().catch(showError),3000);
}
form.onsubmit=async e=>{
 e.preventDefault();if(sending)return;viewId=null;const args=pending||{requestId:crypto.randomUUID(),...Object.fromEntries(new FormData(form))};keepPending(args);sending=true;controls();$('error').textContent='';
 try{const dish=await action('table_serve',args);if(dish.status!=='preparing'){keepPending(null);form.reset();$('draft-notice').hidden=true;}await refresh();}catch(error){showError(error);if([400,409,429,503].includes(error.status))keepPending(null);}finally{sending=false;controls();}
};
$('refresh').onclick=()=>refresh().catch(showError);$('current').onclick=()=>{viewId=null;refresh().catch(showError);};
$('clear').onclick=async()=>{sending=true;controls();try{await action('table_clear',{expectedRevision:snapshot.revision});viewId=null;await refresh();}catch(e){showError(e);}finally{sending=false;controls();}};
async function boot(){
 if(pending)for(const [key,value] of Object.entries(pending)){const input=form.elements.namedItem(key);if(input)input.value=value;}
 if(window.TABLE_PREVIEW){$('connection').textContent='本地餐桌预览 · 示例文字，不调用模型、不连接正式冰箱。';await refresh();return;}
 try{const config=await api('/api/table/config');ready=config.ready;$('connection').textContent=config.message;if(ready)await refresh();}catch(e){showError(e);}controls();
}
document.addEventListener('menu-draft-ready',event=>{
 if(pending||sending){event.preventDefault();$('error').textContent='先确认正在准备的菜，再填入新建议。';return;}
 if([...form.querySelectorAll('input,textarea')].some(input=>input.value.trim())&&!window.confirm('用这道建议替换当前尚未提交的菜品资料吗？')){event.preventDefault();return;}
 for(const [key,value] of Object.entries(event.detail.draft)){const input=form.elements.namedItem(key);if(input)input.value=value;}
 $('draft-notice').hidden=false;$('draft-notice').textContent=(event.detail.kind==='imagined'?'来自想象食材。':'来自现实食材。')+event.detail.notice+(event.detail.inventoryChanged?' 冰箱记录有变化，请核对现有数量。':'');
 form.scrollIntoView({behavior:'smooth',block:'center'});
});
window.addEventListener('focus',()=>{if(ready&&!sending)refresh().catch(showError);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ready&&!sending)refresh().catch(showError);});
boot();



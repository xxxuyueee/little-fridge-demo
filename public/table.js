const $=id=>document.getElementById(id),form=$('dish-form');
let snapshot=null,viewId=null,ready=false,sending=false,timer=null,pending=null;
let canGenerate=false,historyOffset=0,historyToken=0,historyTimer=null;const historyLimit=10;let repeatSource=null;
let refreshToken=0;const commentDrafts=new Map();
const pendingKey='little-fridge-table-pending-v1';
try{pending=JSON.parse(sessionStorage.getItem(pendingKey));if(pending&&typeof pending.requestId!=='string')pending=null;}catch{}
const names={human:'樾',agent:'涧'};
function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
async function api(path,options={}){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(response.status===401){location.href='/login';throw Error('先开门。');}const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'暂时没存上，再看看餐桌。'),{status:response.status});return data;}
async function action(tool,args){if(window.TABLE_PREVIEW)throw Error("本地预览，不调用模型，不动正式餐桌。");return api('/api/table/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tool,args})});}
function keepPending(value){if(!value){pending=null;try{sessionStorage.removeItem(pendingKey);}catch{}return true;}try{sessionStorage.setItem(pendingKey,JSON.stringify(value));pending=value;return true;}catch{$('error').textContent='没存上。你写的还在，再试一次。';return false;}}
function controls(){
 form.noValidate=!!pending;
 for(const b of document.querySelectorAll('[data-reserve]'))b.disabled=!!window.TABLE_PREVIEW||!ready||!!pending||sending;
 for(const input of form.querySelectorAll('input,textarea'))input.readOnly=!!pending||sending;
 $('serve').disabled=!ready||(!canGenerate&&pending?.experience!=='reuse')||sending||!!snapshot?.meal?.dishes.some(d=>d.status==='preparing');
 $('serve').textContent=sending?'正在端菜…':pending?'继续确认这道菜 ↗':'端上桌 ↗';
 $('pending').textContent=pending?"上菜编号留好了。断线后继续确认会用同一个编号，不会重复生成。":'';
 $('clear').disabled=!ready||sending||!!viewId||!snapshot?.meal||snapshot.meal.dishes.some(d=>d.status==='preparing');
}
function render(){
 const meal=snapshot?.meal,host=$('dishes');host.replaceChildren();$('meal-title').textContent=viewId?'那一顿饭，还记得。':'给你留了位置。';
 $('quota').textContent=snapshot?`今天生成了 ${snapshot.usedCalls} / ${snapshot.dailyLimit} 次 · 每天 UTC 零点重置`:'';
 if(!meal?.dishes.length)host.append(el('p',"桌上还空着。想吃什么，端上来。",'empty'));
 for(const dish of meal?.dishes||[]){
 const card=el('article',undefined,'dish');card.dataset.dishId=dish.id;card.append(el('div',`${names[dish.actor]}端上来 · ${new Date(dish.at).toLocaleString()}`,'dish-meta'),el('h3',dish.input.name));
 if(dish.sourceDishId){const source=el('p',undefined,'source-link'),link=el('button','看看原来那道');link.type='button';link.onclick=()=>{viewId=dish.sourceDishId;refresh().catch(showError);};source.append(document.createTextNode(dish.experience==='reuse'?'沿用原来的品尝文字 · ':'这次写了新的品尝文字 · '),link);card.append(source);}
 if(viewId&&dish.status==='ready'){
 const choices=el('div',undefined,'re-serve'),reuse=el('button','沿用旧体验，再上桌'),fresh=el('button','改一改，生成新体验');reuse.type=fresh.type='button';reuse.dataset.reserve='reuse';fresh.dataset.reserve='new';
 reuse.onclick=()=>serveAgain(dish);fresh.onclick=()=>{if(pending||sending)return;if([...form.querySelectorAll('input,textarea')].some(i=>i.value.trim())&&!confirm('用这道菜的资料替换还没提交的内容？'))return;repeatSource=dish.id;for(const [key,value]of Object.entries(dish.input)){const field=form.elements.namedItem(key);if(field)field.value=value;}$('draft-notice').hidden=false;$('draft-notice').textContent='这次会生成新体验，原来的那份也留着。';form.scrollIntoView({behavior:'smooth',block:'center'});};choices.append(reuse,fresh);card.append(choices);
 }
 const details=el('details'),summary=el('summary','这道菜怎么做的');details.append(summary,el('p',`食材：${dish.input.ingredients}\n调味：${dish.input.seasoning}${dish.input.method?'\n做法与口感：'+dish.input.method:''}`,'recipe'));card.append(details);
 if(dish.status==='ready'){
 card.append(el('p',dish.text,'sensory'));const taste=el('button',dish.tastedBy.includes('human')?'再尝一口':'尝一口');taste.type='button';taste.onclick=async()=>{taste.disabled=true;try{await action('table_taste',{id:dish.id});await refresh();}catch(e){$('error').textContent=e.message;taste.disabled=false;}};card.append(taste,el('p',dish.tastedBy.length?dish.tastedBy.map(a=>names[a]).join('、')+"尝过了。":'等你们来尝。','helper'));
 }else card.append(el('p',dish.status==='preparing'?'正在把味道写下来…':dish.status==='interrupted'?"上次做到一半被打断了，没有自动重试。想再试的话，当新菜重新端一次。":dish.error||'这道菜暂时没做好。','helper'));
 const comments=el('div',undefined,'comments');for(const c of dish.comments){const line=el('p',undefined,'comment');line.append(el('strong',names[c.actor]+'：'),document.createTextNode(c.text));comments.append(line);}
 const cf=el('form',undefined,'comment-form'),label=el('label','留一句自己的感受'),input=el('textarea');input.required=true;input.maxLength=600;input.setAttribute('aria-label','给'+dish.input.name+'留言');input.value=commentDrafts.get(dish.id)||'';input.oninput=()=>commentDrafts.set(dish.id,input.value);label.append(input);const submit=el('button','留在这里');submit.type='submit';cf.append(label,submit);const commentId=window.TABLE_PREVIEW?'preview-only':crypto.randomUUID();if(window.TABLE_PREVIEW){submit.disabled=true;input.disabled=true;tasteDisable(card);}
 cf.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{await action('table_comment',{id:dish.id,requestId:commentId,text:input.value});commentDrafts.delete(dish.id);await refresh();}catch(error){$('error').textContent=error.message;submit.disabled=false;}};comments.append(cf);card.append(comments);host.append(card);
 }

 controls();
}
function tasteDisable(card){for(const b of card.querySelectorAll('button'))b.disabled=true;}
function showError(e){$('error').textContent=e.message;$('connection').textContent="连接断了，看到的是上次的餐桌。";}
async function refresh(){
 clearTimeout(timer);if(window.TABLE_PREVIEW){const sample=structuredClone(window.TABLE_PREVIEW);snapshot=viewId?{...sample,meal:{...sample.meal,dishes:sample.meal.dishes.filter(d=>d.id===viewId)}}:sample;render();return;}
 const requestedView=viewId,token=++refreshToken;const next=await api('/api/table/state'+(viewId?'?dishId='+encodeURIComponent(viewId):''));if(token!==refreshToken||viewId!==requestedView)return;snapshot=next;$('connection').textContent='餐桌已同步 · '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
 if(pending){const dish=snapshot.meal?.dishes.find(d=>d.id===pending.requestId);if(dish&&dish.status!=='preparing'){keepPending(null);form.reset();repeatSource=null;}}
 render();if(snapshot.meal?.dishes.some(d=>d.status==='preparing'))timer=setTimeout(()=>refresh().catch(showError),3000);
}
form.onsubmit=async e=>{
 e.preventDefault();if(sending)return;viewId=null;const fields=Object.fromEntries(new FormData(form));const args=pending||(repeatSource?{requestId:crypto.randomUUID(),id:repeatSource,experience:'new',changes:fields,_tool:'table_serve_again'}:{requestId:crypto.randomUUID(),...fields});if(!keepPending(args))return;sending=true;controls();$('error').textContent='';
 try{const {_tool,...body}=args;const dish=await action(_tool||'table_serve',body);if(dish.status!=='preparing'){keepPending(null);form.reset();repeatSource=null;$('draft-notice').hidden=true;}await refresh();await loadHistory();}catch(error){showError(error);if([400,409,429,503].includes(error.status))keepPending(null);}finally{sending=false;controls();}
};
$('refresh').onclick=()=>refresh().catch(showError);$('current').onclick=()=>{viewId=null;refresh().catch(showError);};
$('clear').onclick=async()=>{sending=true;controls();try{await action('table_clear',{expectedRevision:snapshot.revision});viewId=null;await refresh();}catch(e){showError(e);}finally{sending=false;controls();}};

async function loadHistory(){const token=++historyToken;try{let result;if(window.TABLE_PREVIEW){const items=window.TABLE_PREVIEW.meal.dishes.map(d=>({id:d.id,name:d.input.name})).filter(d=>d.name.includes($('history-query').value));result={items,total:items.length,offset:0,hasMore:false};}else{const query=new URLSearchParams({offset:historyOffset,limit:historyLimit,query:$('history-query').value});for(const key of ['from','to'])if($('history-'+key).value)query.set(key,$('history-'+key).value);result=await api('/api/table/history?'+query);}if(token!==historyToken)return;if(!result.items.length&&historyOffset>0){historyOffset=Math.max(0,historyOffset-historyLimit);return loadHistory();}$('history').replaceChildren();for(const dish of result.items){const button=el('button',dish.name);button.type='button';button.onclick=()=>{viewId=dish.id;refresh().catch(showError);};$('history').append(button);}if(!result.items.length)$('history').append(el('p','没找到这道菜，换个名字或日期看看。','helper'));$('history-count').textContent=result.total+' 道 · 第 '+(Math.floor(historyOffset/historyLimit)+1)+' 页';$('history-prev').disabled=historyOffset===0;$('history-next').disabled=!result.hasMore;}catch(e){$('error').textContent=e.message;}}
async function serveAgain(dish){if(pending||sending||!ready)return;const args={requestId:crypto.randomUUID(),id:dish.id,experience:'reuse',_tool:'table_serve_again'};if(!keepPending(args))return;sending=true;controls();$('error').textContent='';try{const {_tool,...body}=args;const result=await action(_tool,body);if(result.status!=='preparing')keepPending(null);viewId=null;await refresh();await loadHistory();}catch(e){showError(e);if([400,409,429,503].includes(e.status))keepPending(null);}finally{sending=false;controls();}}
$('history-search').onclick=()=>{clearTimeout(historyTimer);historyOffset=0;loadHistory();};$('history-query').oninput=()=>{clearTimeout(historyTimer);historyTimer=setTimeout(()=>{historyOffset=0;loadHistory();},300);};for(const key of ['from','to'])$('history-'+key).onchange=()=>{historyOffset=0;loadHistory();};$('history-prev').onclick=()=>{historyOffset=Math.max(0,historyOffset-historyLimit);loadHistory();};$('history-next').onclick=()=>{historyOffset+=historyLimit;loadHistory();};

async function boot(){
 if(pending?._tool==='table_serve_again'&&pending.experience==='new')repeatSource=pending.id;
 if(pending)for(const [key,value] of Object.entries(pending._tool==='table_serve_again'?(pending.changes||{}):pending)){const input=form.elements.namedItem(key);if(input)input.value=value;}
 if(window.TABLE_PREVIEW){$('connection').textContent="本地预览 · 示例，不调用模型，不连正式冰箱。";await refresh();await loadHistory();return;}
 try{const config=await api('/api/table/config');ready=config.ready;canGenerate=config.canGenerate??config.ready;$('connection').textContent=config.message;if(ready)await Promise.all([refresh(),loadHistory()]);}catch(e){showError(e);}controls();
}
document.addEventListener('menu-draft-ready',event=>{
 if(pending||sending){event.preventDefault();$('error').textContent='先确认正在准备的菜，再填入新建议。';return;}
 if([...form.querySelectorAll('input,textarea')].some(input=>input.value.trim())&&!window.confirm("用这个建议替换还没提交的菜品？")){event.preventDefault();return;}
 repeatSource=null;
 for(const [key,value] of Object.entries(event.detail.draft)){const input=form.elements.namedItem(key);if(input)input.value=value;}
 $('draft-notice').hidden=false;$('draft-notice').textContent=(event.detail.kind==='imagined'?'来自想象食材。':'来自现实食材。')+event.detail.notice+(event.detail.inventoryChanged?"冰箱有变化，看看数量对不对。":'');
 form.scrollIntoView({behavior:'smooth',block:'center'});
});
window.addEventListener('focus',()=>{if(ready&&!sending)refresh().catch(showError);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ready&&!sending)refresh().catch(showError);});
boot();



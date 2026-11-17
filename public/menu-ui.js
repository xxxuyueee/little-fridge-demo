const $=id=>document.getElementById(id),key='little-fridge-menu-pending-v1';
let ready=false,foods=[],pending=null,plan=null,sending=false,poll=null,readToken=0;
try{pending=JSON.parse(sessionStorage.getItem(key));if(pending&&typeof pending.requestId!=='string')pending=null;}catch{}
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
async function api(path,options={}){const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(r.status===401){location.assign('/login');throw Error('先开门。');}const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||'菜单暂时没写好。'),{status:r.status});return data;}
function keep(value){pending=value;try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);}catch{}}
function error(e){$('menu-error').textContent=e.message;}
async function action(tool,args){return api('/api/menu/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tool,args})});}
function controls(){
 const locked=sending||!!pending;for(const input of $('menu-form').querySelectorAll('input,select'))input.disabled=locked;
 $('menu-generate').disabled=!ready||sending||plan?.status==='preparing';$('menu-generate').textContent=sending?'正在想菜单…':pending?'继续确认这份菜单 ↗':'帮我们想几道菜 ↗';
 $('menu-new').hidden=!plan||plan.status==='preparing';$('menu-new').disabled=sending||!!pending;$('menu-refresh').disabled=locked;
}
function renderFoods(){
 const host=$('menu-foods');host.replaceChildren();const matching=foods.filter(f=>f.kind===$('menu-kind').value);
 for(const f of matching){const label=node('label'),check=node('input');check.type='checkbox';check.name='food';check.value=f.id;check.checked=!!pending?.foodIds.includes(f.id);label.append(check,document.createTextNode(`${f.name} · ${f.quantity}${f.unit}${f.expiresOn?' · 标注 '+f.expiresOn:''}`));host.append(label);}
 if(!matching.length)host.append(node('p','这一类还没有食材，先回冰箱放一点吧。','helper'));controls();
}
async function getFoods(){const source=window.MENU_PREVIEW?{foods:window.MENU_PREVIEW.foods}:await api('/api/state');foods=source.foods;renderFoods();}
async function history(){
 const data=window.MENU_PREVIEW?{usedCalls:1,dailyLimit:6,history:[]}:await api('/api/menu/state');
 $('menu-quota').textContent=`今日菜单建议 ${data.usedCalls} / ${data.dailyLimit} 次 · 按 UTC 日期重置 · 与端菜额度分开计算`;
 $('menu-history').replaceChildren();for(const item of data.history){const b=node('button',new Date(item.at).toLocaleDateString()+' · '+item.names.join('、'));b.type='button';b.onclick=()=>readPlan(item.id).catch(error);$('menu-history').append(b);}
}
function renderPlan(){
 const host=$('menu-results');host.replaceChildren();if(!plan){controls();return;}
 if(plan.status!=='ready'){host.append(node('p',plan.status==='preparing'?'正在根据选中的食材写建议…':plan.status==='interrupted'?'上次生成被重启打断，没有自动重试。':plan.error||'菜单暂时没写好。','helper'));controls();return;}
 for(const [index,s] of plan.suggestions.entries()){
 const card=node('article',undefined,'menu-recipe');card.append(node('span',plan.request.kind==='real'?'现实食材 · 菜品建议':'想象食材 · 菜品建议','draft'),node('h3',s.name));
 card.append(node('p',s.foodIds.map(id=>plan.foods.find(f=>f.id===id)?.name||'食材').join('、')),node('p',s.reason,'helper'),node('p','建议做法：'+s.method,'recipe'),node('p','建议调味：'+s.seasoning,'helper'));
 const b=node('button','填入上菜表单 ↗');b.type='button';b.onclick=async()=>{b.disabled=true;try{
 const result=window.MENU_PREVIEW?{draft:{name:s.name,ingredients:s.foodIds.map(id=>plan.foods.find(f=>f.id===id).name).join('、'),seasoning:s.seasoning,method:s.method},kind:plan.request.kind,notice:'这是建议做法，还不是实际烹饪记录。请确认后再端上桌。',inventoryChanged:false}:await action('menu_prepare',{id:plan.id,index});
 document.dispatchEvent(new CustomEvent('menu-draft-ready',{detail:result,cancelable:true}));
 }catch(e){error(e);}finally{b.disabled=false;}};card.append(b);host.append(card);
 }
 controls();
}
async function readPlan(id){
 clearTimeout(poll);const token=++readToken;const next=window.MENU_PREVIEW?window.MENU_PREVIEW.plan:await api('/api/menu/state?id='+encodeURIComponent(id));if(token!==readToken)return;plan=next;
 if(pending?.requestId===id&&plan.status!=='preparing')keep(null);renderPlan();
 if(plan.status==='preparing')poll=setTimeout(()=>readPlan(id).catch(error),3000);
}
$('menu-kind').onchange=renderFoods;
$('menu-refresh').onclick=()=>getFoods().catch(error);
$('menu-new').onclick=()=>{keep(null);plan=null;$('menu-error').textContent='';renderPlan();renderFoods();};
$('menu-form').onsubmit=async event=>{
 event.preventDefault();if(sending)return;let args=pending;
 if(!args){const ids=[...$('menu-foods').querySelectorAll('input:checked')].map(c=>c.value);if(!ids.length||ids.length>12){error(Error('请选择 1–12 样食材。'));return;}args={requestId:crypto.randomUUID(),foodIds:ids,kind:$('menu-kind').value,preference:$('menu-preference').value,seasoning:$('menu-seasoning').value};}
 keep(args);sending=true;$('menu-error').textContent='';controls();
 try{plan=await action('menu_suggest',args);if(plan.status!=='preparing')keep(null);renderPlan();await history();if(plan.status==='preparing')poll=setTimeout(()=>readPlan(plan.id).catch(error),3000);}
 catch(e){error(e);if([400,409,429,503].includes(e.status))keep(null);}
 finally{sending=false;controls();}
};
async function boot(){
 if(pending){$('menu-kind').value=pending.kind;$('menu-preference').value=pending.preference;$('menu-seasoning').value=pending.seasoning;}
 if(window.MENU_PREVIEW){$('menu-connection').textContent='本地示例：可以选建议填入表单，不调用模型。';await getFoods();plan=window.MENU_PREVIEW.plan;await history();renderPlan();return;}
 try{const config=await api('/api/menu/config');ready=config.ready;$('menu-connection').textContent=config.message;if(ready){await getFoods();await history();if(pending)try{await readPlan(pending.requestId);}catch(e){if(e.status!==404)throw e;}}}catch(e){error(e);}controls();
}
boot();


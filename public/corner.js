const $=id=>document.getElementById(id),key='little-fridge-corner-visit-v1';let pending=null,saving=false,lamp=true;
try{pending=sessionStorage.getItem(key);}catch{}
const localTime=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
async function api(path,options={}){const r=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(r.status===401){location.assign('/login');throw Error('先开门。');}const data=await r.json();if(!r.ok)throw Error(data.error||'暂时没读到，再试一次。');return data;}
function render(state){$('visits').replaceChildren();for(const v of state.visits){const li=document.createElement('li');li.textContent='🤍 '+localTime(v.at);$('visits').append(li);}$('visit-status').textContent=state.visitCount?`${state.visitCount} 次来访 · Irvine 当地时间`:'门边还没有心意。';}
async function weather(){try{const w=await api('/api/corner/weather');if(!w.available){$('weather').textContent='暂时看不清窗外';$('weather-time').textContent='天气服务暂时不可用，稍后再看看。';return;}
 const label=w.code===0?'晴':w.code<=3?'多云':w.code<=48?'雾':w.code<=67?'雨':w.code<=77?'雪':w.code<=82?'阵雨':w.code<=86?'阵雪':'雷雨';
 $('weather').textContent=`${Math.round(w.temperature)}°C · ${label}${w.isDay===false?' · 夜晚':''}`;$('weather-time').textContent=(w.stale?"还没更新，这是上次的 ·":'天气时间 · ')+localTime(w.observedAt);
 const credit=$('weather-credit');if(credit){credit.href=w.source==='nws-ksna'?'https://www.weather.gov/sgx/':'https://open-meteo.com/';credit.textContent=w.source==='nws-ksna'?'Weather data by NWS · KSNA ↗':'Weather data by Open-Meteo ↗';}
 if(typeof w.isDay==='boolean'){const stops=document.querySelectorAll('#sky stop');stops[0].setAttribute('stop-color',w.isDay?'#b8cbd0':'#535e76');stops[1].setAttribute('stop-color',w.isDay?'#ecedde':'#9aa3af');$('weather-orb').setAttribute('fill',w.isDay?'#fff3c9':'#eee9d7');}$('weather-clouds').setAttribute('visibility',w.code>0?'visible':'hidden');$('weather-rain').setAttribute('visibility',w.code>=51?'visible':'hidden');
 }catch(e){$('weather').textContent='暂时看不清窗外';$('weather-time').textContent=e.message;}}
$('visit').onclick=async()=>{if(saving)return;saving=true;$('visit').disabled=true;$('error').textContent='';try{
 if(!pending){pending=crypto.randomUUID();sessionStorage.setItem(key,pending);}const state=await api('/api/corner/visit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:pending})});render(state);pending=null;try{sessionStorage.removeItem(key);}catch{}$('visit-status').textContent="🤍 留好了。时间按 Irvine 当地算。";
 }catch(e){$('error').textContent=e.message+' 重试会沿用同一次来访。';}finally{saving=false;$('visit').disabled=false;}};
function toggle(){lamp=!lamp;$('lamp-light').style.display=lamp?'':'none';$('lamp-toggle').checked=lamp;$('lamp-status').textContent=lamp?'灯亮着。':'灯关好了。';}
$('diary-door').onclick=()=>$('visit').click();$('diary-door').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('visit').click();}};
$('lamp-toggle').onclick=toggle;$('lamp').onclick=toggle;$('lamp').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle();}};
async function refreshVisits(){try{render(await api('/api/corner/state'));$('visit').disabled=false;}catch(e){$('error').textContent=e.message;}}
await Promise.allSettled([weather(),refreshVisits()]);
setInterval(()=>{if(!document.hidden)weather();},15*60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){weather();if(!saving)refreshVisits();}});

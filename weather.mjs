import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const IRVINE_WEATHER_URL='https://api.open-meteo.com/v1/forecast?latitude=33.6846&longitude=-117.8265&current=temperature_2m,weather_code,is_day&timezone=America%2FLos_Angeles&timeformat=unixtime';
export const IRVINE_STATION_URL='https://api.weather.gov/stations/KSNA/observations/latest';
const valid=(c,now)=>c&&typeof c.temperature==='number'&&Number.isFinite(c.temperature)&&c.temperature>=-70&&c.temperature<=65&&Number.isInteger(c.code)&&c.code>=0&&c.code<=99&&(c.isDay===null||typeof c.isDay==='boolean')&&Number.isFinite(Date.parse(c.observedAt))&&Date.parse(c.observedAt)<=now+15*60000;
const error=code=>Object.assign(new Error('Weather unavailable'),{weatherCode:code});
export function createWeather({fetchImpl=fetch,now=()=>Date.now(),timeoutMs=8000,fallback=true,directory=process.env.FRIDGE_DATA_DIR}={}){
 let cached=null,expires=0,retryAt=0,pending=null,loading=null,diagnostic=[];const file=directory&&join(directory,'weather-cache.json');
 const result=stale=>({city:'Irvine, CA',timezone:'America/Los_Angeles',available:!!cached&&now()-Date.parse(cached.observedAt)<24*3600000,stale,...cached,diagnostic});
 async function load(){if(!loading)loading=(async()=>{if(!file)return;try{const bytes=await readFile(file);if(bytes.length>4096)return;const c=JSON.parse(bytes);if(!valid(c,now())||!['open-meteo','nws-ksna'].includes(c.source)||!Number.isFinite(Date.parse(c.fetchedAt))||Date.parse(c.fetchedAt)>now())return;cached=c;expires=Date.parse(c.fetchedAt)+15*60000;}catch{}})();await loading;}
 async function persist(){if(!file)return;const temp=file+'.'+randomUUID()+'.tmp';try{await mkdir(directory,{recursive:true});await writeFile(temp,JSON.stringify(cached),{mode:0o600});await rename(temp,file);}catch{/* The last valid weather remains usable even if this optional cache cannot be written. */}finally{await unlink(temp).catch(()=>{});}}
 async function json(url){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);try{
 const r=await fetchImpl(url,{signal:controller.signal,redirect:'error',headers:{'User-Agent':'little-fridge-weather/1.0 (https://little-fridge-demo.onrender.com)',Accept:'application/json'}});if(!r.ok){await r.body?.cancel().catch(()=>{});throw error('HTTP_'+r.status);}
 const reader=r.body?.getReader();if(!reader)throw error('EMPTY');let size=0,chunks=[];try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>100000)throw error('SIZE');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw error('JSON');}
 }catch(e){if(e.weatherCode)throw e;throw error(controller.signal.aborted?'TIMEOUT':'NETWORK');}finally{clearTimeout(timer);}}
 function openMeteo(data){const c=data.current;if(data.current_units?.temperature_2m!=='°C'||!Number.isSafeInteger(c?.time)||![0,1].includes(c.is_day))throw error('FORMAT');return {temperature:c.temperature_2m,code:c.weather_code,isDay:!!c.is_day,observedAt:new Date(c.time*1000).toISOString(),source:'open-meteo'};}
 function station(data){const p=data.properties;if(p?.temperature?.unitCode!=='wmoUnit:degC'||typeof p.temperature.value!=='number')throw error('FORMAT');let icon='';try{const u=new URL(p.icon);if(u.origin==='https://api.weather.gov')icon=u.pathname;}catch{}const phase=/\/(day|night)\//.exec(icon)?.[1];const tail=icon.split('/').at(-1)||'',amount=p.cloudLayers?.at(-1)?.amount;
 const code=/ts/.test(tail)?95:/fzra|ip/.test(tail)?66:/sn|snow|sleet/.test(tail)?71:/ra|rain/.test(tail)?61:/fg|fog|haze/.test(tail)?45:/ovc|bkn/.test(tail)||['OVC','BKN'].includes(amount)?3:/sct/.test(tail)||amount==='SCT'?2:/few/.test(tail)||amount==='FEW'?1:0;
 return {temperature:p.temperature.value,code,isDay:phase?phase==='day':null,observedAt:p.timestamp,source:'nws-ksna'};}
 async function read(){await load();if(cached&&now()<expires)return result(false);if(now()<retryAt)return result(true);if(pending)return pending;
 pending=(async()=>{diagnostic=[];for(const [source,url,parse]of [['open-meteo',IRVINE_WEATHER_URL,openMeteo],...(fallback?[['nws-ksna',IRVINE_STATION_URL,station]]:[])]){try{const c=parse(await json(url));if(!valid(c,now()))throw error('FORMAT');if(now()-Date.parse(c.observedAt)>3*3600000)throw error('STALE');cached={...c,fetchedAt:new Date(now()).toISOString()};expires=now()+15*60000;retryAt=0;await persist();return result(false);}catch(e){diagnostic.push({source,code:e.weatherCode||'FORMAT'});}}
 retryAt=now()+60000;return result(true);
 })();try{return await pending;}finally{pending=null;}}
 return {read};
}

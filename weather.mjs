// Fixed city; no browser location or configurable proxy URL. Open-Meteo personal/non-commercial API.
export const IRVINE_WEATHER_URL='https://api.open-meteo.com/v1/forecast?latitude=33.6846&longitude=-117.8265&current=temperature_2m,weather_code,is_day&timezone=America%2FLos_Angeles&timeformat=unixtime';
export function createWeather({fetchImpl=fetch,now=()=>Date.now(),timeoutMs=8000}={}){
 let cached=null,expires=0,retryAt=0,pending=null;
 const result=stale=>({city:'Irvine, CA',timezone:'America/Los_Angeles',available:!!cached,stale,...cached});
 async function read(){
 if(cached&&now()<expires)return result(false);if(now()<retryAt)return result(true);if(pending)return pending;
 pending=(async()=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);try{
 const response=await fetchImpl(IRVINE_WEATHER_URL,{signal:controller.signal,redirect:'error'});if(!response.ok){await response.body?.cancel().catch(()=>{});throw Error('Weather unavailable');}
 const reader=response.body?.getReader();if(!reader)throw Error('Empty weather');let size=0,chunks=[];try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>100000)throw Error('Too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
 const data=JSON.parse(Buffer.concat(chunks).toString()),c=data.current;
 if(data.current_units?.temperature_2m!=='°C'||!Number.isFinite(c?.temperature_2m)||c.temperature_2m< -70||c.temperature_2m>65||!Number.isInteger(c.weather_code)||c.weather_code<0||c.weather_code>99||![0,1].includes(c.is_day)||!Number.isSafeInteger(c.time)||Math.abs(now()-c.time*1000)>3*3600000)throw Error('Invalid current weather');
 cached={temperature:c.temperature_2m,code:c.weather_code,isDay:!!c.is_day,observedAt:new Date(c.time*1000).toISOString(),fetchedAt:new Date(now()).toISOString()};expires=now()+15*60000;retryAt=0;return result(false);
 }catch{retryAt=now()+60000;return result(true);}finally{clearTimeout(timer);pending=null;}})();return pending;
 }
 return {read};
}

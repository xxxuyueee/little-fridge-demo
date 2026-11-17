import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWeather,IRVINE_WEATHER_URL,IRVINE_STATION_URL} from '../weather.mjs';
const at=Date.parse('2026-11-17T20:00Z');
const primary=()=>({current_units:{temperature_2m:'°C'},current:{temperature_2m:21.4,weather_code:0,is_day:1,time:at/1000}});
const station=()=>({properties:{timestamp:new Date(at).toISOString(),temperature:{unitCode:'wmoUnit:degC',value:20},icon:'https://api.weather.gov/icons/land/day/few?size=medium'}});
test('primary HTTP failure falls back to KSNA and coalesces concurrent readers',async()=>{
 const urls=[],w=createWeather({now:()=>at,directory:null,fetchImpl:async(url,opts)=>{urls.push(url);assert.equal(opts.redirect,'error');assert.match(opts.headers['User-Agent'],/little-fridge/);return url===IRVINE_WEATHER_URL?new Response('',{status:429}):new Response(JSON.stringify(station()));}});
 const results=await Promise.all([w.read(),w.read(),w.read()]);assert.equal(urls.length,2);assert.deepEqual(urls,[IRVINE_WEATHER_URL,IRVINE_STATION_URL]);assert.equal(results[0].available,true);assert.equal(results[0].source,'nws-ksna');assert.equal(results[0].temperature,20);assert.equal(results[0].code,1);assert.deepEqual(results[0].diagnostic,[{source:'open-meteo',code:'HTTP_429'}]);await w.read();assert.equal(urls.length,2);
});
test('network/JSON/format/stale failures expose only diagnostic codes and never render invalid temperatures',async()=>{
 for(const mode of ['network','json','format','stale']){const w=createWeather({now:()=>at,directory:null,fetchImpl:async url=>{if(url===IRVINE_STATION_URL)throw Error('private-network-detail');if(mode==='network')throw Error('secret-debug-detail');if(mode==='json')return new Response('not json');const p=primary();if(mode==='format')p.current.temperature_2m=null;else p.current.time-=4*3600;return new Response(JSON.stringify(p));}}),r=await w.read();assert.equal(r.available,false);assert.equal(r.diagnostic[0].code,{network:'NETWORK',json:'JSON',format:'FORMAT',stale:'STALE'}[mode]);assert.doesNotMatch(JSON.stringify(r),/private|secret/);}
});
test('disk weather survives restart; unreadable cache is harmless, very old data is not shown as current',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'weather-cache-'));t.after(()=>rm(directory,{recursive:true,force:true}));const w=createWeather({directory,now:()=>at,fetchImpl:async()=>new Response(JSON.stringify(primary()))});await w.read();let calls=0;const reload=createWeather({directory,now:()=>at+60000,fetchImpl:async()=>{calls++;throw Error('Must not fetch fresh cache');}});assert.equal((await reload.read()).available,true);assert.equal(calls,0);
 const stale=createWeather({directory,now:()=>at+16*60000,fetchImpl:async()=>{throw Error('offline');}});assert.equal((await stale.read()).stale,true);
 const expired=createWeather({directory,now:()=>at+25*3600000,fetchImpl:async()=>{throw Error('offline');}});assert.equal((await expired.read()).available,false);assert.match(await readFile(join(directory,'weather-cache.json'),'utf8'),/open-meteo/);
 await writeFile(join(directory,'weather-cache.json'),'broken');assert.equal((await createWeather({directory,now:()=>at,fetchImpl:async()=>new Response(JSON.stringify(primary()))}).read()).available,true);
});
test('fallback null temperature never becomes zero; unknown daylight is explicit rather than false night',async()=>{
 for(const temperature of [null,18]){const p=station();p.properties.temperature.value=temperature;p.properties.icon=null;const w=createWeather({directory:null,now:()=>at,fetchImpl:async url=>url===IRVINE_WEATHER_URL?new Response('',{status:503}):new Response(JSON.stringify(p))}),r=await w.read();assert.equal(r.available,temperature!==null);if(temperature!==null)assert.equal(r.isDay,null);}
});

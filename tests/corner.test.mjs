import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createCorner} from '../corner.mjs';
import {createWeather,IRVINE_WEATHER_URL} from '../weather.mjs';
import {createDiningTable} from '../dining.mjs';
import {createFridgeServer} from '../http.mjs';
import {createStore} from '../store.mjs';
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'fridge-corner-'));t.after(()=>rm(dir,{recursive:true,force:true}));return {dir,env:{FRIDGE_DATA_DIR:dir}};}
test('diary persists only through MCP projection; visits deduplicate and survive restart',async t=>{
 const f=await fixture(t),corner=createCorner(f),id=randomUUID(),text='Only Jian should see this diary';
 await corner.perform('corner_diary_write',{requestId:id,text});assert.deepEqual(await corner.inspect(),{visits:[],visitCount:0});
 await assert.rejects(corner.perform('corner_diary_read',{id},'human'),{status:403});
 await corner.perform('corner_diary_write',{requestId:id,text});await assert.rejects(corner.perform('corner_diary_write',{requestId:id,text:'changed'}),{status:409});
 const visit={requestId:randomUUID()};await Promise.all([corner.visit(visit),corner.visit(visit)]);assert.equal((await corner.inspect()).visitCount,1);
 const reloaded=createCorner(f);assert.equal((await reloaded.perform('corner_diary_read',{id})).text,text);assert.equal((await reloaded.perform('corner_diary_read',{})).entries.length,1);assert.equal((await reloaded.inspect()).visitCount,1);assert.doesNotMatch(JSON.stringify(await reloaded.inspect()),/Only Jian|entries|text|"id"/);
 for(const args of [{requestId:'../../secret'},{requestId:randomUUID(),text:'leak'}])await assert.rejects(corner.visit(args),{status:400});
 await assert.rejects(corner.perform('corner_diary_write',{requestId:randomUUID(),text:'x'.repeat(6001)}),{status:400});
 await writeFile(join(f.dir,'jian-corner.json'),'broken');await assert.rejects(createCorner(f).inspect(),{status:503});assert.equal(await readFile(join(f.dir,'jian-corner.json'),'utf8'),'broken');
});
test('weather caches, coalesces requests and labels stale/unavailable results without exposing provider text',async()=>{
 let clock=Date.parse('2026-11-17T04:00:00Z'),calls=0,bad=false;
 const weather=createWeather({fallback:false,now:()=>clock,fetchImpl:async url=>{calls++;assert.equal(url,IRVINE_WEATHER_URL);if(bad)throw Error('upstream-private-error');return new Response(JSON.stringify({current_units:{temperature_2m:'°C'},current:{temperature_2m:21.5,weather_code:2,is_day:0,time:Math.floor(clock/1000)}}));}});
 const results=await Promise.all([weather.read(),weather.read(),weather.read()]);assert.equal(calls,1);assert.equal(results[0].isDay,false);assert.equal(results[0].stale,false);await weather.read();assert.equal(calls,1);
 clock+=16*60000;bad=true;const stale=await weather.read();assert.equal(calls,2);assert.equal(stale.stale,true);assert.equal(stale.temperature,21.5);await weather.read();assert.equal(calls,2);assert.doesNotMatch(JSON.stringify(stale),/private/);
 const off=createWeather({fetchImpl:async()=>new Response('bad')});assert.equal((await off.read()).available,false);
 const invalid=createWeather({fallback:false,now:()=>clock,fetchImpl:async()=>new Response(JSON.stringify({current_units:{temperature_2m:'°F'},current:{temperature_2m:72,weather_code:0,is_day:1,time:clock/1000}}))});assert.equal((await invalid.read()).available,false);
});
test('journal includes current saved meal immediately, survives restart and uses existing Flash call once',async t=>{
 const f=await fixture(t);let calls=0;const table=createDiningTable({...f,env:{...f.env,FRIDGE_TABLE_ENABLED:'true',TASTE_DEEPSEEK_API_KEY:'mock-key'},fetchImpl:async(url,options)=>{calls++;assert.equal(JSON.parse(options.body).model,'deepseek-flash');return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'热乎乎的葱香。'}}]}));}});
 const args={requestId:randomUUID(),name:'葱油鸡腿',ingredients:'鸡腿、小葱',seasoning:'盐',method:'蒸熟'};await table.perform('table_serve',args,'human');let state=await table.inspect();assert.equal(state.journal.length,1);assert.equal(state.history.length,0);assert.equal(state.journal[0].status,'open');assert.equal(state.journal[0].dishes[0].name,args.name);
 const reload=createDiningTable({...f,env:{...f.env,FRIDGE_TABLE_ENABLED:'true'},writer:async()=>{throw Error('No paid read');}});const dish=(await reload.inspect()).meal.dishes[0];assert.equal(dish.input.ingredients,args.ingredients);assert.equal(dish.text,'热乎乎的葱香。');await reload.perform('table_serve',args,'human');assert.equal(calls,1);
 state=await reload.inspect();await reload.perform('table_clear',{expectedRevision:state.revision},'human');const after=await reload.inspect();assert.equal(after.journal.length,1);assert.equal(after.journal[0].status,'archived');assert.equal(after.history.length,1);
});
test('corner owner routes enforce login and origin; no diary web route; original MCP still works',async t=>{
 const f=await fixture(t),corner=createCorner(f),store=await createStore({directory:f.dir}),config={origin:'https://fridge.example',password:'owner-password-at-least-twenty-characters',secret:'mcp-secret-at-least-thirty-two-characters'},server=createFridgeServer({store,config,corner,weather:{read:async()=>({available:false})}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await fetch(base+'/corner/',{redirect:'manual'})).status,303);for(const path of ['/api/corner/state','/api/corner/weather','/api/corner/diary'])assert.equal((await fetch(base+path)).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await fetch(base+'/corner/',{headers:{cookie}})).status,200);assert.equal((await post('/api/corner/visit',{requestId:randomUUID()},{cookie,origin:'https://evil.example'})).status,403);
 const id=randomUUID();await corner.perform('corner_diary_write',{requestId:id,text:'private-diary-marker'});
 for(const path of ['/api/corner/diary','/api/corner/backup','/api/corner/action'])assert.equal((await fetch(base+path,{headers:{cookie}})).status,404);
 const state=await (await fetch(base+'/api/corner/state',{headers:{cookie}})).text();assert.doesNotMatch(state,/private-diary|entries/);
 assert.equal((await post('/api/corner/visit',{requestId:randomUUID()},{cookie,origin:config.origin})).status,200);
 const rpc={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'corner_diary_read',arguments:{id}}};assert.equal((await post('/mcp',rpc)).status,401);assert.match(await (await post('/mcp',rpc,{Authorization:'Bearer '+config.secret})).text(),/private-diary-marker/);
 const inspect=await (await post('/mcp',{...rpc,params:{name:'fridge_inspect',arguments:{}}},{Authorization:'Bearer '+config.secret})).json();assert.equal(inspect.result.isError,false);assert.equal(store.snapshot().revision,0);assert.equal((await fetch(base+'/health')).status,200);
});

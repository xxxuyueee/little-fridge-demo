import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
import {createMenuPlanner,MENU_TOOLS,MENU_PROMPT} from '../menu.mjs';
async function fixture(t,overrides={}){const dir=await mkdtemp(join(tmpdir(),'fridge-menu-'));t.after(()=>rm(dir,{recursive:true,force:true}));const store=await createStore({directory:dir});
 const food=await store.perform('fridge_store_food',{name:'鸡蛋',quantity:6,unit:'个',kind:'real',zone:'top',icon:'eggs',note:'do not send this private note'});
 const imagined=await store.perform('fridge_store_food',{name:'想象的牛奶',quantity:1,unit:'瓶',kind:'imagined',zone:'top',icon:'milk'});
 await store.perform('fridge_place_magnet',{label:'private magnet',style:'note',text:'private magnet writing'});
 return {dir,store,food:food.item,imagined:imagined.item,env:{FRIDGE_TABLE_ENABLED:'true',TASTE_DEEPSEEK_API_KEY:'private-model-key',FRIDGE_DATA_DIR:dir,...overrides}};
}
const args=f=>({requestId:randomUUID(),foodIds:[f.food.id],kind:'real',preference:'简单一点',seasoning:'盐、油'});
const answer=(f,change={})=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({suggestions:[{name:'炒鸡蛋',foodIds:[f.food.id],seasoning:'盐、油',method:'可将鸡蛋打散后炒制。',reason:'食材简单。',...change}]})}}]}));
test('suggestions use only selected food fields, no secrets or notes; prepare is free and does not serve or deduct',async t=>{
 const f=await fixture(t);let calls=0;const before=f.store.snapshot(),planner=createMenuPlanner({...f,fetchImpl:async(url,options)=>{calls++;const body=JSON.parse(options.body);assert.equal(url,'https://api.deepseek.com/chat/completions');assert.equal(body.messages[0].content,MENU_PROMPT);assert.equal(body.response_format.type,'json_object');assert.equal(body.max_tokens,1000);assert.equal(options.redirect,'error');const payload=JSON.parse(body.messages[1].content);assert.deepEqual(payload.foods.map(x=>x.id),[f.food.id]);assert.doesNotMatch(body.messages[1].content,/private|想象的牛奶/);return answer(f);}});
 const raw=args(f),plan=await planner.perform('menu_suggest',raw,'human');assert.equal(plan.status,'ready');assert.equal(plan.actor,'human');assert.equal(calls,1);
 assert.deepEqual(await planner.perform('menu_suggest',raw),plan);assert.equal(calls,1);
 const prepared=await planner.perform('menu_prepare',{id:plan.id,index:0});assert.equal(prepared.draft.ingredients,'鸡蛋');assert.equal(prepared.kind,'real');assert.equal(prepared.inventoryChanged,false);assert.equal(calls,1);assert.deepEqual(f.store.snapshot(),before);
 assert.doesNotMatch(JSON.stringify(await planner.exportState()),/private-model-key|private magnet|do not send/);
 const reload=createMenuPlanner({...f});assert.deepEqual(await reload.inspect(plan.id),plan);
});
test('mixed kinds, nonexistent IDs, excessive selections and malformed arguments fail before billing',async t=>{
 const f=await fixture(t);let calls=0;const p=createMenuPlanner({...f,fetchImpl:async()=>{calls++;return answer(f);}});
 for(const raw of [{...args(f),foodIds:[f.food.id,f.imagined.id]},{...args(f),foodIds:['missing']},{...args(f),foodIds:[]},{...args(f),foodIds:Array(13).fill(f.food.id)},{...args(f),preference:'x'.repeat(181)},{...args(f),kind:'anything'},{...args(f),actor:'agent'}])await assert.rejects(p.perform('menu_suggest',raw));
 assert.equal(calls,0);await assert.rejects(p.perform('menu_prepare',{id:randomUUID(),index:0,extra:true}));
});
test('concurrent duplicate reserves once, same ID cannot change request, unrelated requests are blocked',async t=>{
 const f=await fixture(t);let calls=0,release;const gate=new Promise(r=>release=r),p=createMenuPlanner({...f,fetchImpl:async()=>{calls++;await gate;return answer(f);}}),raw=args(f);
 const first=p.perform('menu_suggest',raw);while(!calls)await new Promise(r=>setTimeout(r,2));assert.equal((await p.perform('menu_suggest',raw)).status,'preparing');await assert.rejects(p.perform('menu_suggest',{...raw,preference:'different'}),{status:409});await assert.rejects(p.perform('menu_suggest',args(f)),{status:429});release();await first;assert.equal(calls,1);
});
test('unselected food references, invalid output, auth failures, oversized and timed-out responses are safe failures',async t=>{
 for(const kind of ['unselected','malformed','auth','oversized','timeout','extra']){
 const f=await fixture(t);let calls=0;const p=createMenuPlanner({...f,timeoutMs:5,fetchImpl:async(url,{signal})=>{calls++;
 if(kind==='unselected')return answer(f,{foodIds:[f.imagined.id]});if(kind==='extra')return answer(f,{credential:'private-model-key'});
 if(kind==='auth')return new Response('private-model-key',{status:401});if(kind==='oversized')return new Response('x'.repeat(100001));if(kind==='timeout')return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('private-model-key')),{once:true}));return new Response('private-model-key');}}),raw=args(f);
 const plan=await p.perform('menu_suggest',raw);assert.equal(plan.status,'failed');assert.doesNotMatch(JSON.stringify(plan),/private-model-key/);assert.equal((await p.perform('menu_suggest',raw)).status,'failed');assert.equal(calls,1);assert.equal((await p.inspect()).usedCalls,1);
 }
});
test('quota survives restart, resets by UTC day, and interrupted calls never replay',async t=>{
 const f=await fixture(t,{FRIDGE_MENU_DAILY_CALLS:'1'});let time=Date.parse('2026-11-16T23:59Z'),calls=0;const p=createMenuPlanner({...f,now:()=>time,fetchImpl:async()=>{calls++;return answer(f);}}),raw=args(f);await p.perform('menu_suggest',raw);await assert.rejects(p.perform('menu_suggest',args(f)),{status:429});
 const file=join(f.dir,'menu-plans.json'),s=JSON.parse(await readFile(file));s.plans[0].status='preparing';delete s.plans[0].suggestions;await writeFile(file,JSON.stringify(s));
 const reload=createMenuPlanner({...f,now:()=>time,fetchImpl:async()=>{calls++;return answer(f);}});assert.equal((await reload.perform('menu_suggest',raw)).status,'interrupted');assert.equal(calls,1);await assert.rejects(reload.perform('menu_suggest',args(f)),{status:429});time+=120000;await reload.perform('menu_suggest',args(f));assert.equal(calls,2);
});
test('prepare rechecks inventory; removed or changed-kind foods rejected, quantity changes flagged',async t=>{
 const f=await fixture(t),p=createMenuPlanner({...f,fetchImpl:async()=>answer(f)}),raw=args(f),plan=await p.perform('menu_suggest',raw);
 await f.store.perform('fridge_take_food',{id:f.food.id,quantity:1});assert.equal((await p.perform('menu_prepare',{id:plan.id,index:0})).inventoryChanged,true);
 await f.store.perform('fridge_take_food',{id:f.food.id,quantity:5});await assert.rejects(p.perform('menu_prepare',{id:plan.id,index:0}),{status:409});assert.deepEqual(await p.perform('menu_suggest',raw),plan);
});
test('corrupt records preserved, failed reservation does not send a request, disabled planner never calls',async t=>{
 const f=await fixture(t);let calls=0;const p=createMenuPlanner({...f,fetchImpl:async()=>{calls++;return answer(f);}});await p.perform('menu_suggest',args(f));const file=join(f.dir,'menu-plans.json');
 await rename(file,file+'.old');await mkdir(file);await assert.rejects(p.perform('menu_suggest',args(f)));assert.equal(calls,1);await rm(file,{recursive:true});await writeFile(file,'bad');await assert.rejects(createMenuPlanner({...f}).inspect(),{status:503});assert.equal(await readFile(file,'utf8'),'bad');
 for(const overrides of [{FRIDGE_TABLE_ENABLED:'false'},{TASTE_DEEPSEEK_API_KEY:''},{FRIDGE_MENU_DAILY_CALLS:'31'}]){const off=createMenuPlanner({...f,env:{...f.env,...overrides},fetchImpl:async()=>{throw Error('must not call');}});assert.equal((await off.config()).ready,false);await assert.rejects(off.perform('menu_suggest',args(f)),{status:503});}
});
test('menu HTTP and MCP share records; authentication, same-origin and original tools remain enforced',async t=>{
 const f=await fixture(t),planner=createMenuPlanner({...f,fetchImpl:async()=>answer(f)}),config={origin:'https://fridge.example',password:'password-with-at-least-20-characters',secret:'mcp-secret-with-at-least-32-characters'};
 const server=createFridgeServer({store:f.store,config,menuPlanner:planner});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 for(const path of ['/api/menu/config','/api/menu/state','/api/menu/backup'])assert.equal((await fetch(base+path)).status,401);assert.equal((await post('/api/menu/action',{tool:'menu_suggest',args:args(f)})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await post('/api/menu/action',{tool:'menu_suggest',args:args(f)},{cookie,origin:'https://evil.example'})).status,403);
 const plan=await (await post('/api/menu/action',{tool:'menu_suggest',args:args(f)},{cookie,origin:config.origin})).json();assert.equal(plan.status,'ready');
 const rpc=(method,params)=>post('/mcp',{jsonrpc:'2.0',id:1,method,params},{Authorization:'Bearer '+config.secret});
 const listed=await (await rpc('tools/list')).json();assert.ok(MENU_TOOLS.every(t=>listed.result.tools.some(x=>x.name===t.name)));
 const seen=await (await rpc('tools/call',{name:'menu_inspect',arguments:{id:plan.id}})).json();assert.equal(seen.result.isError,false);assert.equal(JSON.parse(seen.result.content[0].text).id,plan.id);
 const fridge=await (await rpc('tools/call',{name:'fridge_inspect',arguments:{}})).json();assert.equal(fridge.result.isError,false);assert.equal((await fetch(base+'/api/menu/backup',{headers:{cookie}})).status,200);
 assert.equal((await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401);
});


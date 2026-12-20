import {FINANCE_TOOLS} from '../plaid.mjs';
import {HEALTH_TOOLS} from '../ios-bridge.mjs';
import {TIME_TOOLS} from '../time-tool.mjs';
import {TODO_TOOLS} from '../todo.mjs';
import {PUSH_TOOLS} from '../push.mjs';
import {CORNER_TOOLS} from '../corner.mjs';
import { MENU_TOOLS } from '../menu.mjs';
import { TABLE_TOOLS } from '../dining.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStore, TOOLS } from '../store.mjs';
import { createFridgeServer, configuration } from '../http.mjs';
const food={name:'草莓牛奶',quantity:2,unit:'瓶',zone:'top',kind:'imagined',icon:'milk',note:'记得热一下'};
const config={secret:'test-fridge-mcp-secret-32-characters',password:'test-fridge-web-password-20-characters',origin:'https://fridge.example'};

test('shared state: store, consume, move, notes, positions and history survive restart',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'fridge-state-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const store=await createStore({directory});assert.equal(store.snapshot().foods.length,0);
 const put=await store.perform('fridge_store_food',food,'agent');
 assert.equal((await store.perform('fridge_inspect',{area:'inside'})).foods[0].id,put.item.id);
 assert.equal(store.snapshot().events.at(-1).actor,'agent');
 await store.perform('fridge_move_food',{id:put.item.id,zone:'door'},'human');
 await store.perform('fridge_take_food',{id:put.item.id,quantity:.5,action:'eat'},'human');
 assert.equal(store.snapshot().foods[0].quantity,1.5);
 assert.equal(store.snapshot().foods[0].zone,'door');
 const m=await store.perform('fridge_place_magnet',{label:'记得想我',text:'我在。',style:'note',x:.3,y:.4},'human');
 await store.perform('fridge_move_magnet',{id:m.item.id,x:.7,y:.5,rotation:-10});
 await store.perform('fridge_write_note',{id:m.item.id,text:'欢迎回家。'});
 const restored=await createStore({directory});assert.deepEqual(restored.snapshot(),store.snapshot());
 assert.equal(restored.snapshot().magnets[0].text,'欢迎回家。');
 await restored.perform('fridge_take_food',{id:put.item.id,quantity:1.5});assert.equal(restored.snapshot().foods.length,0);
 await restored.perform('fridge_remove_magnet',{id:m.item.id});assert.equal(restored.snapshot().magnets.length,0);
 assert.ok(restored.snapshot().events.length>=8);
});

test('concurrent actions cannot consume the same last food twice',async()=>{
 const store=await createStore();const {item}=await store.perform('fridge_store_food',{...food,quantity:1});
 const results=await Promise.allSettled([store.perform('fridge_take_food',{id:item.id,quantity:1}),store.perform('fridge_take_food',{id:item.id,quantity:1})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(store.snapshot().foods.length,0);assert.equal(store.snapshot().revision,2);
});

test('invalid actions do not change state; real and imagined remain distinct',async()=>{
 const store=await createStore();const {item}=await store.perform('fridge_store_food',{...food,kind:'real',expiresOn:'2026-12-01'});
 const before=store.snapshot();
 for(const [tool,args] of [
  ['fridge_store_food',{...food,quantity:-1}],['fridge_store_food',{...food,quantity:Infinity}],
  ['fridge_store_food',{...food,expiresOn:'2026-02-30'}],['fridge_store_food',{...food,zone:'elsewhere'}],
  ['fridge_take_food',{id:item.id,quantity:99}],['fridge_move_food',{id:'unknown',zone:'top'}],
  ['fridge_place_magnet',{label:'x',style:'note',x:2}],['fridge_inspect',{area:'all',evil:true}],['unknown',{}]
 ])await assert.rejects(store.perform(tool,args));
 assert.deepEqual(store.snapshot(),before);assert.equal(before.foods[0].kind,'real');
 const outside=await store.perform('fridge_inspect',{area:'outside'});assert.equal(outside.foods,undefined);
});

test('failed disk write does not report or commit success; corrupt files are not reset',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'fridge-failure-'));const moved=directory+'-moved';
 t.after(async()=>{await rm(directory,{recursive:true,force:true});await rm(moved,{recursive:true,force:true});});
 const store=await createStore({directory});await store.perform('fridge_store_food',food);const before=store.snapshot();
 await rename(directory,moved);await assert.rejects(store.perform('fridge_store_food',food));assert.deepEqual(store.snapshot(),before);await rename(moved,directory);
 await writeFile(join(directory,'fridge.json'),'{bad json');await assert.rejects(createStore({directory}));
});

test('authenticated MCP and human API operate on one shared store; public requests cannot bypass access control',async t=>{
 const store=await createStore();const server=createFridgeServer({store,config});server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();});const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,value,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(value)});
 assert.equal((await fetch(base+'/health')).status,200);
 assert.equal((await fetch(base+'/',{redirect:'manual'})).status,303);
 assert.equal((await fetch(base+'/api/state')).status,401);
 assert.equal((await post('/api/action',{tool:'fridge_store_food',args:food})).status,401);
 assert.equal((await post('/session',{password:config.password},{origin:'https://evil.example'})).status,403);
 assert.equal((await post('/session',{password:'wrong'},{origin:config.origin})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];assert.match(login.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);
 assert.equal((await fetch(base+'/api/state',{headers:{cookie:cookie+'extra'}})).status,401);
 assert.equal((await fetch(base+'/api/state',{headers:{cookie}})).status,200);
 assert.equal((await post('/api/action',{tool:'fridge_store_food',args:food},{cookie,origin:'https://evil.example'})).status,403);
 assert.equal((await post('/api/action',{tool:'fridge_store_food',args:food},{cookie})).status,403);
 assert.equal((await post('/mcp',{})).status,401);assert.equal((await post('/mcp',{},{cookie})).status,401);
 const rpc=async(method,params)=>{const response=await post('/mcp',{jsonrpc:'2.0',id:31,method,params},{authorization:`Bearer ${config.secret}`});assert.equal(response.status,200);return response.json();};
 assert.equal((await rpc('initialize',{})).result.serverInfo.name,'our-little-fridge');
 assert.equal((await rpc('tools/list',{})).result.tools.length,TOOLS.length+TABLE_TOOLS.length+MENU_TOOLS.length+CORNER_TOOLS.length+PUSH_TOOLS.length+TODO_TOOLS.length+TIME_TOOLS.length+HEALTH_TOOLS.length+FINANCE_TOOLS.length);
 assert.equal((await rpc('tools/call',{name:'fridge_store_food',arguments:food})).result.isError,false);
 const humanState=await (await fetch(base+'/api/state',{headers:{cookie}})).json();assert.equal(humanState.foods[0].name,food.name);assert.equal(humanState.events[0].actor,'agent');
 const humanAction=await post('/api/action',{tool:'fridge_place_magnet',args:{label:'hello',text:'欢迎回家',style:'note'}},{cookie,origin:config.origin});assert.equal(humanAction.status,200);
 const result=await rpc('tools/call',{name:'fridge_inspect',arguments:{area:'outside'}});const state=JSON.parse(result.result.content[0].text);assert.equal(state.magnets[0].text,'欢迎回家');assert.equal(state.recentEvents.at(-1).actor,'human');
 const denied=await rpc('tools/call',{name:'fridge_take_food',arguments:{id:humanState.foods[0].id,quantity:99}});assert.equal(denied.result.isError,true);
 for(const path of ['/state/fridge.json','/server.mjs','/api/unknown','/.env'])assert.equal((await fetch(base+path,{headers:{cookie}})).status,404);
 assert.equal((await post('/api/logout',{},{cookie,origin:config.origin})).status,200);
});

test('production requires credentials; preview data is clearly separate and has no MCP access',async t=>{
 assert.throws(()=>configuration({}));assert.throws(()=>configuration({FRIDGE_MCP_SECRET:config.secret,FRIDGE_WEB_PASSWORD:config.password,FRIDGE_PUBLIC_ORIGIN:'http://example.com'}));
 const store=await createStore({demo:true});assert.ok(store.snapshot().foods.every(f=>f.kind==='imagined'));
 const server=createFridgeServer({store,demo:true});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`;assert.equal((await fetch(base+'/')).status,200);assert.equal((await (await fetch(base+'/api/state')).json()).demo,true);assert.equal((await fetch(base+'/mcp')).status,403);
});

test('shared demo enables MCP while keeping both API and webpage authenticated; new process state resets',async t=>{
 const store=await createStore({demo:true});
 const server=createFridgeServer({store,config,demoData:true});server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();});const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await (await fetch(base+'/health')).json()).mode,'demo');
 assert.equal((await fetch(base+'/',{redirect:'manual'})).status,303);
 assert.equal((await fetch(base+'/api/state')).status,401);
 assert.equal((await post('/mcp',{})).status,401);
 const rpc=async(method,params)=>{const response=await post('/mcp',{jsonrpc:'2.0',id:1,method,params},{authorization:`Bearer ${config.secret}`});assert.equal(response.status,200);return response.json();};
 assert.match((await rpc('initialize',{})).result.instructions,/服务重启会恢复示例/);
 const result=await rpc('tools/call',{name:'fridge_place_magnet',arguments:{label:'来自他的便条',style:'note',text:'冰箱里的牛奶是给你的。'}});assert.equal(result.result.isError,false);
 const login=await post('/session',{password:config.password},{origin:config.origin});const cookie=login.headers.get('set-cookie').split(';')[0];
 const response=await fetch(base+'/api/state',{headers:{cookie}});const snapshot=await response.json();
 assert.equal(snapshot.demo,true);assert.equal(snapshot.preview,false);
 assert.ok(snapshot.magnets.some(m=>m.label==='来自他的便条'));
 assert.equal((await post('/api/action',{tool:'fridge_write_note',args:{id:'demo-note',text:'看到了！'}},{cookie,origin:config.origin})).status,200);
 const inspected=JSON.parse((await rpc('tools/call',{name:'fridge_inspect',arguments:{area:'outside'}})).result.content[0].text);assert.equal(inspected.magnets.find(m=>m.id==='demo-note').text,'看到了！');
 const fresh=await createStore({demo:true});assert.equal(fresh.snapshot().revision,0);assert.ok(!fresh.snapshot().magnets.some(m=>m.label==='来自他的便条'));
 assert.throws(()=>configuration({FRIDGE_MCP_SECRET:config.secret,FRIDGE_WEB_PASSWORD:config.password,FRIDGE_PUBLIC_ORIGIN:config.origin,FRIDGE_MODE:'typo'}));
});

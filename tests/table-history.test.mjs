import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createDiningTable} from '../dining.mjs';
import {createFridgeServer} from '../http.mjs';
import {createStore} from '../store.mjs';
async function fixture(t,extra={}){const dir=await mkdtemp(join(tmpdir(),'table-history-'));t.after(()=>rm(dir,{recursive:true,force:true}));let clock=Date.parse('2026-11-26T20:00Z'),calls=0;const env={FRIDGE_DATA_DIR:dir,FRIDGE_TABLE_ENABLED:'true',FRIDGE_TABLE_DAILY_CALLS:'60',...extra},writer=async()=>{calls++;return '第'+calls+'次写下的热乎葱香。';};const table=createDiningTable({env,writer,now:()=>clock});return {dir,env,writer,table,calls:()=>calls,time:value=>clock=Date.parse(value),now:()=>clock};}
const serve=(table,name='毛豆菜饭')=>table.perform('table_serve',{requestId:randomUUID(),name,ingredients:'米饭、毛豆',seasoning:'盐',method:'炒熟'},'human');
const clear=async table=>table.perform('table_clear',{expectedRevision:(await table.perform('table_inspect')).revision});
const repeat=(table,id,experience='reuse',other={})=>table.perform('table_serve_again',{requestId:randomUUID(),id,experience,...other});
test('inspect is only the current table; history rows contain exactly name and id, with date/search/page limits',async t=>{
 const f=await fixture(t);f.time('2026-10-01T20:00Z');const old=await serve(f.table,'旧米饭');await clear(f.table);
 f.time('2026-11-26T20:00Z');for(let i=0;i<12;i++){await serve(f.table,'毛豆菜饭 '+i);if(i<11)await clear(f.table);}
 const current=await f.table.perform('table_inspect');assert.deepEqual(Object.keys(current).sort(),['canClear','dishes','hasFood','revision']);assert.equal(current.dishes.length,1);assert.equal(current.hasFood,true);assert.equal(current.canClear,true);assert.deepEqual(Object.keys(current.dishes[0]).sort(),['id','name','status','tastedBy']);
 const history=await f.table.perform('table_history');assert.equal(history.total,12);assert.equal(history.items.length,10);assert.equal(history.hasMore,true);assert.ok(history.items.every(d=>JSON.stringify(Object.keys(d).sort())==='["id","name"]'));assert.equal((await f.table.perform('table_history',{offset:10})).items.length,2);assert.equal((await f.table.perform('table_history',{query:'菜饭 11'})).total,1);
 assert.equal((await f.table.perform('table_history',{from:'2026-10-01',to:'2026-10-02'})).items[0].id,old.id);await clear(f.table);const empty=await f.table.perform('table_inspect');assert.deepEqual({...empty,revision:0},{revision:0,hasFood:false,canClear:false,dishes:[]});
 const web=await f.table.webState();assert.equal(web.meal,null);assert.equal(Object.hasOwn(web,'history'),false);assert.equal(Object.hasOwn(web,'journal'),false);
});
test('reuse creates a linked fresh serving without models, quota, old comments or old taste marks; restart replay stays exact',async t=>{
 const f=await fixture(t,{FRIDGE_TABLE_DAILY_CALLS:'1'}),source=await serve(f.table);await f.table.perform('table_taste',{id:source.id});await f.table.perform('table_comment',{id:source.id,requestId:randomUUID(),text:'原来的感想'});await clear(f.table);
 const original=(await f.table.exportState()).meals[0].dishes[0],requestId=randomUUID(),args={requestId,name:'毛豆菜饭',experience:'reuse'},first=await f.table.perform('table_serve_again',args);assert.equal(first.status,'ready');assert.equal(first.sourceDishId,source.id);assert.notEqual(first.id,source.id);assert.equal(f.calls(),1);assert.equal((await f.table.webState()).usedCalls,1);
 const current=(await f.table.webState()).meal.dishes[0];assert.equal(current.text,original.text);assert.deepEqual(current.tastedBy,[]);assert.deepEqual(current.comments,[]);assert.deepEqual((await f.table.exportState()).meals[0].dishes[0],original);
 const noKey=createDiningTable({env:f.env,now:f.now,fetchImpl:async()=>{throw Error('must not generate');}});assert.equal((await noKey.config()).canGenerate,false);assert.equal((await noKey.config()).ready,true);assert.deepEqual(await noKey.perform('table_serve_again',args),first);assert.equal((await noKey.exportState()).meals.flatMap(m=>m.dishes).length,2);
 const reused=await repeat(noKey,source.id);assert.equal(reused.status,'ready');await assert.rejects(repeat(noKey,source.id,'new'),{status:503});assert.equal((await noKey.exportState()).meals.flatMap(m=>m.dishes).length,3);
});
test('new experience keeps source intact, saves edits and calls writer once; retry mismatch cannot spend',async t=>{
 const f=await fixture(t),source=await serve(f.table);await clear(f.table);const requestId=randomUUID(),args={id:source.id,requestId,experience:'new',changes:{name:'更软的毛豆菜饭',method:'多焖一会儿'}};const result=await f.table.perform('table_serve_again',args);assert.equal(f.calls(),2);assert.equal(result.sourceDishId,source.id);assert.equal((await f.table.perform('table_recipe',{id:result.id})).method,'多焖一会儿');
 const taste=await f.table.perform('table_taste',{id:result.id});assert.deepEqual(Object.keys(taste).sort(),['id','name','text']);assert.match(taste.text,/第2次/);assert.match((await f.table.perform('table_taste',{id:source.id})).text,/第1次/);
 assert.deepEqual(await f.table.perform('table_serve_again',args),result);assert.equal(f.calls(),2);await assert.rejects(f.table.perform('table_serve_again',{...args,experience:'reuse',changes:undefined}),{status:409});assert.equal(f.calls(),2);
 const text=await readFile(join(f.dir,'dining-table.json'),'utf8');assert.doesNotMatch(text,/API_KEY|Bearer/);
});
test('same names require choosing an id and never reserve or generate; unique exact names work',async t=>{
 const f=await fixture(t),one=await serve(f.table,'小鸡腿');await clear(f.table);await serve(f.table,'小鸡腿');await clear(f.table);const before=await readFile(join(f.dir,'dining-table.json'),'utf8'),requestId=randomUUID();
 const choice=await f.table.perform('table_serve_again',{requestId,name:'小鸡腿',experience:'new'});assert.equal(choice.status,'choose');assert.equal(choice.items.length,2);assert.equal(f.calls(),2);assert.equal(await readFile(join(f.dir,'dining-table.json'),'utf8'),before);assert.equal((await f.table.perform('table_recipe',{name:'小鸡腿'})).status,'choose');
 const resolved=await f.table.perform('table_serve_again',{requestId,id:one.id,experience:'reuse'});assert.equal(resolved.status,'ready');assert.equal(f.calls(),2);const unique=await serve(f.table,'唯一的菜');assert.equal((await f.table.perform('table_recipe',{name:'唯一的菜'})).id,unique.id);
});
test('comments are separately searchable and paginated; taste/write results never echo comment history',async t=>{
 const f=await fixture(t);f.time('2026-09-01T20:00Z');const old=await serve(f.table);for(let i=0;i<12;i++){const result=await f.table.perform('table_comment',{id:old.id,requestId:randomUUID(),text:'葱香 '+i});assert.deepEqual(Object.keys(result).sort(),['commentId','id','saved']);}await clear(f.table);f.time('2026-11-26T20:00Z');assert.equal((await f.table.perform('table_comments')).total,0);
 assert.equal((await f.table.perform('table_comments',{id:old.id})).items.length,10);assert.equal((await f.table.perform('table_comments',{id:old.id,offset:10})).items.length,2);assert.equal((await f.table.perform('table_comments',{from:'2026-09-01',to:'2026-09-02',query:'葱香 11'})).total,1);const tasted=await f.table.perform('table_taste',{id:old.id});assert.equal(Object.hasOwn(tasted,'comments'),false);assert.equal(Object.hasOwn(tasted,'input'),false);
});
test('invalid selectors, dates and replay edits leave state unchanged; date boundaries use Irvine',async t=>{
 const f=await fixture(t);f.time('2026-11-01T06:59:00Z');await serve(f.table,'十月最后一天');f.time('2026-11-01T07:01:00Z');await serve(f.table,'十一月第一天');f.time('2026-11-26T20:00Z');const day=await f.table.perform('table_history',{from:'2026-11-01',to:'2026-11-01'});assert.deepEqual(day.items.map(d=>d.name),['十一月第一天']);
 const before=await f.table.exportState();for(const args of [{from:'2026-02-30'},{from:'2026-11-26',to:'2026-11-01'},{limit:31},{offset:-1},{unexpected:true}])await assert.rejects(f.table.perform('table_history',args),{status:400});for(const args of [{},{id:randomUUID(),name:'两个选择'},{name:''}])await assert.rejects(f.table.perform('table_recipe',args),{status:400});
 await assert.rejects(f.table.perform('table_inspect',{mealId:randomUUID()}),{status:400});assert.deepEqual(await f.table.exportState(),before);
});
test('repeat reservations are atomic, concurrent requests deduplicate, storage failures prevent models',async t=>{
 const f=await fixture(t),source=await serve(f.table);await clear(f.table);const args={requestId:randomUUID(),id:source.id,experience:'reuse'};const results=await Promise.all([f.table.perform('table_serve_again',args),f.table.perform('table_serve_again',args)]);assert.deepEqual(results[0],results[1]);assert.equal((await f.table.exportState()).meals.flatMap(m=>m.dishes).length,2);
 const path=join(f.dir,'dining-table.json');await rename(path,path+'.old');await mkdir(path);await assert.rejects(repeat(f.table,source.id,'new'));assert.equal(f.calls(),1);assert.equal((await f.table.exportState()).meals.flatMap(m=>m.dishes).length,2);
});
test('owner APIs and MCP enforce auth; current web state omits history and MCP exposes all new tools',async t=>{
 const f=await fixture(t),store=await createStore({directory:f.dir}),config={origin:'https://fridge.example',password:'owner-password-at-least-twenty-characters',secret:'mcp-secret-at-least-thirty-two-characters'},server=createFridgeServer({store,config,diningTable:f.table});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port,post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 for(const path of ['/api/table/history','/api/table/comments'])assert.equal((await fetch(base+path)).status,401);const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0],headers={cookie,origin:config.origin};
 const source=await serve(f.table);await clear(f.table);const args={requestId:randomUUID(),id:source.id,experience:'reuse'};assert.equal((await post('/api/table/action',{tool:'table_serve_again',args},{cookie,origin:'https://evil.example'})).status,403);
 const rpc=(name,arguments_,token=config.secret)=>post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:arguments_}},{authorization:'Bearer '+token});assert.equal((await rpc('table_history',{},'wrong')).status,401);const repeated=await (await rpc('table_serve_again',args)).json();assert.equal(repeated.result.isError,false);assert.equal(f.calls(),1);
 const state=await (await fetch(base+'/api/table/state',{headers})).json();assert.equal(Object.hasOwn(state,'journal'),false);assert.equal(Object.hasOwn(state,'history'),false);const history=await (await fetch(base+'/api/table/history',{headers})).json();assert.ok(history.items.every(x=>Object.keys(x).length===2));assert.equal((await fetch(base+'/api/table/history?limit=&limit=10',{headers})).status,400);const mcp=await (await rpc('table_inspect',{})).json();assert.equal(JSON.parse(mcp.result.content[0].text).hasFood,true);assert.equal(store.snapshot().revision,0);
});
test('new repeat quota and failures never auto retry; original remains readable',async t=>{
 const f=await fixture(t,{FRIDGE_TABLE_DAILY_CALLS:'1'}),source=await serve(f.table);await clear(f.table);const before=await f.table.exportState();await assert.rejects(repeat(f.table,source.id,'new'),{status:429});assert.deepEqual(await f.table.exportState(),before);assert.equal(f.calls(),1);
 const failed=createDiningTable({env:{...f.env,FRIDGE_TABLE_DAILY_CALLS:'60'},writer:async()=>{throw Error('fail');},now:f.now}),args={requestId:randomUUID(),id:source.id,experience:'new'};const result=await failed.perform('table_serve_again',args);assert.equal(result.status,'failed');assert.deepEqual(await failed.perform('table_serve_again',args),result);assert.match((await failed.perform('table_taste',{id:source.id})).text,/第1次/);
});

test('capacity limit refuses another serving without deleting or replacing any old dish',async t=>{
 const f=await fixture(t),source=await serve(f.table),seed=await f.table.exportState(),template=seed.meals[0].dishes[0];seed.meals=[];
 for(let i=0;i<200;i++){if(i%12===0)seed.meals.push({id:randomUUID(),at:template.at,closedAt:template.at,status:'archived',dishes:[]});seed.meals.at(-1).dishes.push({...structuredClone(template),id:i===0?source.id:randomUUID()});}
 const file=join(f.dir,'dining-table.json'),original=JSON.stringify(seed);await writeFile(file,original);const loaded=createDiningTable({env:f.env,writer:async()=>{throw Error('must not generate');}});await assert.rejects(repeat(loaded,source.id),{status:409});assert.equal((await loaded.exportState()).meals.flatMap(m=>m.dishes).length,200);assert.equal(await readFile(file,'utf8'),original);
});

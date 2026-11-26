import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createDiningTable,TABLE_TOOLS} from '../dining.mjs';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
const input=()=>({requestId:randomUUID(),name:'葱油鸡腿',ingredients:'鸡腿、小葱、姜',seasoning:'盐、生抽、葱油',method:'热的，鸡皮软糯'});
const response=()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'葱香先散开，鸡肉柔软，入口温热，咸鲜后留着一点姜的清香。'}}]}));
async function fixture(t,extra={}){const dir=await mkdtemp(join(tmpdir(),'dining-'));t.after(()=>rm(dir,{recursive:true,force:true}));return {dir,env:{FRIDGE_TABLE_ENABLED:'true',FRIDGE_DATA_DIR:dir,TASTE_DEEPSEEK_API_KEY:'private-test-key',...extra}};}
test('single generation shared by actors, replay, restart, archive and comments, without changing inventory',async t=>{
 const {env,dir}=await fixture(t);let calls=0;const table=createDiningTable({env,fetchImpl:async()=>{calls++;return response();}}),store=await createStore({directory:dir}),before=store.snapshot(),args=input();
 const dish=await table.perform('table_serve',args,'human');assert.equal(dish.status,'ready');assert.equal(dish.actor,'human');assert.equal(calls,1);
 assert.deepEqual(await table.perform('table_serve',args),dish);assert.equal(calls,1);
 await assert.rejects(table.perform('table_serve',{...args,name:'不同的菜'}),{status:409});
 await table.perform('table_taste',{id:dish.id},'agent');await table.perform('table_taste',{id:dish.id},'agent');assert.equal(calls,1);
 const comment={id:dish.id,requestId:randomUUID(),text:'葱香很舒服。'};await table.perform('table_comment',comment,'agent');await table.perform('table_comment',comment,'agent');
 let s=await table.inspect();assert.equal(s.meal.dishes[0].comments.length,1);assert.deepEqual(s.meal.dishes[0].tastedBy,['agent']);
 await assert.rejects(table.perform('table_clear',{expectedRevision:0}),{status:409});await table.perform('table_clear',{expectedRevision:s.revision});
 s=await table.inspect();assert.equal(s.meal,null);assert.equal(s.history.length,1);const old=await table.inspect(s.history[0].id);assert.equal(old.meal.dishes[0].text,'葱香先散开，鸡肉柔软，入口温热，咸鲜后留着一点姜的清香。');assert.equal(Object.hasOwn(dish,'text'),false);
 const restart=createDiningTable({env,fetchImpl:async()=>{throw Error('Do not call');}});assert.deepEqual(await restart.inspect(s.history[0].id),old);
 assert.deepEqual(store.snapshot(),before);assert.doesNotMatch(await readFile(join(dir,'dining-table.json'),'utf8'),/private-test-key/);
});
test('duplicate concurrent serves reserve once, distinct serves and clear are blocked while preparing',async t=>{
 const {env}=await fixture(t);let release,calls=0;const gate=new Promise(r=>release=r);const table=createDiningTable({env,fetchImpl:async()=>{calls++;await gate;return response();}}),args=input();
 const first=table.perform('table_serve',args);while(!calls)await new Promise(r=>setTimeout(r,2));
 const replay=await table.perform('table_serve',args);assert.equal(replay.status,'preparing');assert.equal(calls,1);
 await assert.rejects(table.perform('table_serve',input()),{status:429});const s=await table.inspect();await assert.rejects(table.perform('table_clear',{expectedRevision:s.revision}),{status:409});release();await first;
});
test('durable quota, UTC rollover, disabled mode, validation and no automatic retries',async t=>{
 const {env}=await fixture(t,{FRIDGE_TABLE_DAILY_CALLS:'1'});let time=Date.parse('2026-11-16T23:59Z'),calls=0;
 const table=createDiningTable({env,now:()=>time,fetchImpl:async()=>{calls++;return new Response('private-test-key',{status:401});}}),args=input();
 const d=await table.perform('table_serve',args);assert.equal(d.status,'failed');assert.doesNotMatch(JSON.stringify(d),/private-test-key/);await table.perform('table_serve',args);assert.equal(calls,1);
 await assert.rejects(table.perform('table_serve',input()),{status:429});time+=120000;await table.perform('table_serve',input());assert.equal(calls,2);
 const disabled=createDiningTable({env:{...env,FRIDGE_TABLE_ENABLED:'false'}});assert.equal((await disabled.config()).ready,false);await assert.rejects(disabled.inspect(),{status:503});
 for(const [name,args] of [['table_serve',{...input(),temperature:'secret'}],['table_serve',{...input(),requestId:'bad'}],['table_comment',{id:randomUUID(),requestId:randomUUID(),text:'x'.repeat(601)}],['table_inspect',{mealId:'bad'}],['table_clear',{expectedRevision:-1}]])await assert.rejects(table.perform(name,args));
});
test('restart interrupts pending request without billing replay; corrupt storage is preserved',async t=>{
 const {env,dir}=await fixture(t);const table=createDiningTable({env,fetchImpl:async()=>response()}),args=input();await table.perform('table_serve',args);
 const file=join(dir,'dining-table.json'),s=JSON.parse(await readFile(file));s.meals[0].dishes[0].status='preparing';delete s.meals[0].dishes[0].text;await writeFile(file,JSON.stringify(s));let calls=0;
 const restarted=createDiningTable({env,fetchImpl:async()=>{calls++;return response();}});assert.equal((await restarted.perform('table_serve',args)).status,'interrupted');assert.equal(calls,0);
 await writeFile(file,'{corrupt');await assert.rejects(createDiningTable({env}).inspect(),{status:503});assert.equal(await readFile(file,'utf8'),'{corrupt');
});
test('request is bounded, fixed provider, matching sensory prompt; malformed, oversized, truncated and timeouts sanitized',async t=>{
 for(const kind of ['ok','malformed','oversized','truncated','timeout']){
 const {env}=await fixture(t);let calls=0;const table=createDiningTable({env,timeoutMs:8,fetchImpl:async(url,options)=>{calls++;assert.equal(url,'https://api.deepseek.com/chat/completions');const body=JSON.parse(options.body);assert.equal(body.model,'deepseek-flash');assert.equal(body.thinking.type,'disabled');assert.equal(body.max_tokens,384);assert.equal(options.redirect,'error');
 if(kind==='timeout')return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('private-test-key')),{once:true}));
 if(kind==='malformed')return new Response('private-test-key');if(kind==='oversized')return new Response('x'.repeat(100001));if(kind==='truncated')return new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'partial'}}]}));return response();}});
 const d=await table.perform('table_serve',input());assert.equal(d.status,kind==='ok'?'ready':'failed');assert.equal(calls,1);assert.doesNotMatch(JSON.stringify(d),/private-test-key/);
 }
});
test('failed durable reservation does not send a billable request',async t=>{
 const {env,dir}=await fixture(t);let calls=0;const table=createDiningTable({env,fetchImpl:async()=>{calls++;return response();}});await table.perform('table_serve',input());
 const file=join(dir,'dining-table.json');await rename(file,file+'.old');await (await import('node:fs/promises')).mkdir(file);await assert.rejects(table.perform('table_serve',input()));assert.equal(calls,1);
});
test('MCP and owner API share table; no anonymous or cross-origin bypass, original MCP still works',async t=>{
 const {env,dir}=await fixture(t),diningTable=createDiningTable({env,fetchImpl:async()=>response()}),store=await createStore({directory:dir});
 const config={secret:'mcp-secret-with-at-least-32-characters',password:'web-password-at-least-20-characters',origin:'https://fridge.example'};
 const server=createFridgeServer({store,config,diningTable});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 for(const path of ['/api/table/config','/api/table/state','/api/table/backup'])assert.equal((await fetch(base+path)).status,401);
 assert.equal((await fetch(base+'/table/',{redirect:'manual'})).status,303);assert.equal((await post('/api/table/action',{tool:'table_serve',args:input()})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await post('/api/table/action',{tool:'table_serve',args:input()},{cookie,origin:'https://evil.example'})).status,403);
 assert.equal((await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401);
 const rpc=(method,params)=>post('/mcp',{jsonrpc:'2.0',id:1,method,params},{Authorization:'Bearer '+config.secret});
 const tools=await (await rpc('tools/list')).json();assert.ok(TABLE_TOOLS.every(t=>tools.result.tools.some(s=>s.name===t.name)));
 const old=await (await rpc('tools/call',{name:'fridge_inspect',arguments:{}})).json();assert.equal(old.result.isError,false);
 const served=await (await post('/api/table/action',{tool:'table_serve',args:input()},{cookie,origin:config.origin})).json();
 const tasted=await (await rpc('tools/call',{name:'table_taste',arguments:{id:served.id}})).json();assert.equal(tasted.result.isError,false);
 const state=await (await fetch(base+'/api/table/state',{headers:{cookie}})).json();assert.deepEqual(state.meal.dishes[0].tastedBy,['agent']);assert.doesNotMatch(JSON.stringify(state),/private-test-key|mcp-secret/);
 assert.equal((await fetch(base+'/api/table/backup',{headers:{cookie}})).status,200);assert.equal((await fetch(base+'/health')).status,200);assert.equal(store.snapshot().revision,0);
});
test('standalone preview builds from exact frontend script and does not expose keys or external assets',async()=>{
 const {spawnSync}=await import('node:child_process');const result=spawnSync(process.execPath,['build-table-preview.mjs'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});assert.equal(result.status,0,result.stderr);
 const html=await readFile(new URL('../table-preview.html',import.meta.url),'utf8'),js=await readFile(new URL('../public/table.js',import.meta.url),'utf8');assert.ok(html.includes(js));assert.match(html,/window.TABLE_PREVIEW=/);assert.doesNotMatch(html,/<(?:script|link)[^>]+(?:src|href)="\//);assert.doesNotMatch(html,/private-test-key|TASTE_DEEPSEEK_API_KEY/);
});

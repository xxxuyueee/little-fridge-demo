import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createTodoList,TODO_TOOLS} from '../todo.mjs';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
async function dir(t){const path=await mkdtemp(join(tmpdir(),'fridge-todo-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
const add=(todo,items,requestId=randomUUID(),actor='agent')=>todo.perform('todo_add',{requestId,items},actor);
const update=(todo,id,expectedVersion,changes,requestId=randomUUID())=>todo.perform('todo_update',{requestId,id,expectedVersion,changes});
test('compact paginated list searches notes without returning them, filters and conditional reads',async t=>{
 const todo=createTodoList({directory:await dir(t)});
 await add(todo,Array.from({length:15},(_,i)=>({title:'食材 '+i,category:i%2?'other':'shopping',quantity:2,unit:'份',note:'备注 搜索'+i})));
 const list=await todo.list();assert.equal(list.items.length,10);assert.equal(list.total,15);assert.equal(list.hasMore,true);assert.deepEqual(list.items.map(i=>i.title),Array.from({length:10},(_,i)=>'食材 '+i));assert.ok(list.items.every(i=>!Object.hasOwn(i,'note')&&!Object.hasOwn(i,'createdBy')));
 assert.equal((await todo.list({offset:10})).items.length,5);
 assert.equal((await todo.list({category:'shopping'})).total,8);
 const found=await todo.list({query:'备注 搜索14'});assert.equal(found.total,1);assert.equal((await todo.get(found.items[0].id)).note,'备注 搜索14');
 assert.deepEqual(await todo.list({sinceRevision:1}),{revision:1,unchanged:true});
});
test('durable edits, completion, reopening and removal share versions and preserve history',async t=>{
 const directory=await dir(t),todo=createTodoList({directory});const a=await add(todo,[{title:'买毛豆',note:'樾写的',dueOn:'2026-11-20'}],randomUUID(),'human'),id=a.items[0].id;
 await update(todo,id,1,{done:true});assert.equal((await todo.list()).total,0);assert.equal((await todo.list({status:'done'})).total,1);
 const restarted=createTodoList({directory});assert.equal((await restarted.get(id)).createdBy,'human');assert.equal((await restarted.get(id)).updatedBy,'agent');
 await update(restarted,id,2,{done:false,title:'买豌豆',category:'other'});assert.equal((await restarted.list()).items[0].title,'买豌豆');
 await restarted.perform('todo_remove',{id,expectedVersion:3,requestId:randomUUID()});assert.equal((await restarted.list({status:'all'})).total,0);await assert.rejects(restarted.get(id),{status:404});
 const backup=await createTodoList({directory}).exportState();assert.equal(backup.items[0].title,'买豌豆');assert.ok(backup.items[0].removedAt);assert.equal(backup.items[0].version,4);assert.equal(backup.requests.length,4);
});
test('lost responses replay exactly once across restarts, conflicting edits cannot overwrite',async t=>{
 const directory=await dir(t),todo=createTodoList({directory}),requestId=randomUUID(),items=[{title:'毛豆'}];
 const original=await add(todo,items,requestId);assert.deepEqual(await add(createTodoList({directory}),items,requestId),original);assert.equal((await todo.list()).total,1);
 await assert.rejects(add(todo,[{title:'牛奶'}],requestId),{status:409});const id=original.items[0].id;
 const outcomes=await Promise.allSettled([update(todo,id,1,{title:'A'}),update(todo,id,1,{title:'B'})]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(outcomes.find(r=>r.status==='rejected').reason.status,409);
 const retryId=randomUUID(),changed=await update(todo,id,2,{done:true},retryId);assert.deepEqual(await update(todo,id,2,{done:true},retryId),changed);
 assert.equal((await todo.exportState()).revision,3);
});
test('invalid inputs leave state untouched including invalid dates, nested fields and prototype keys',async t=>{
 const todo=createTodoList({directory:await dir(t)});
 for(const item of [{title:''},{title:'x'.repeat(81)},{title:'x',quantity:0},{title:'x',quantity:Infinity},{title:'x',dueOn:'2026-02-30'},{title:'x',dueOn:'2026-2-3'},{title:'x',admin:true},{title:'x',category:'private'},{title:'x',note:'x'.repeat(401)}])await assert.rejects(add(todo,[item]),{status:400});
 await assert.rejects(add(todo,Array.from({length:21},()=>({title:'x'}))),{status:400});
 for(const args of [{limit:31},{offset:-1},{offset:1.2},{sinceRevision:-1},{query:[]},{unexpected:true},JSON.parse('{"__proto__":{}}')])await assert.rejects(todo.list(args),{status:400});
 await assert.rejects(add(todo,[{title:'合法的'},{title:''}]),{status:400});assert.equal((await todo.exportState()).revision,0);
});
test('corrupt disk is retained and failed writes do not change memory or receipts',async t=>{
 const directory=await dir(t),file=join(directory,'todo-list.json');await writeFile(file,'broken');const bad=createTodoList({directory});await assert.rejects(bad.list(),{status:503});await assert.rejects(add(bad,[{title:'x'}]),{status:503});assert.equal(await readFile(file,'utf8'),'broken');
 await rm(file);const todo=createTodoList({directory});await todo.list();const moved=directory+'-moved';t.after(()=>rm(moved,{recursive:true,force:true}));await rename(directory,moved);await writeFile(directory,'blocked');await assert.rejects(add(todo,[{title:'no'}]),{status:503});assert.equal((await todo.exportState()).revision,0);await rm(directory);await rename(moved,directory);await add(todo,[{title:'yes'}]);assert.equal((await todo.list()).total,1);
});
test('owner session, same-origin writes and MCP bearer protect one shared list without touching fridge',async t=>{
 const directory=await dir(t),todo=createTodoList({directory}),store=await createStore({directory}),config={origin:'https://fridge.example',password:'web-password-with-at-least-20-characters',secret:'mcp-secret-with-at-least-32-characters'};
 const app=createFridgeServer({store,config,todo});app.listen(0,'127.0.0.1');await once(app,'listening');t.after(()=>{app.closeAllConnections();app.close();});const base='http://127.0.0.1:'+app.address().port;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 const rpc=(method,params,token=config.secret)=>post('/mcp',{jsonrpc:'2.0',id:1,method,params},{authorization:'Bearer '+token});
 for(const path of ['/api/todo/state','/api/todo/item','/api/todo/backup'])assert.equal((await fetch(base+path)).status,401);
 assert.equal((await post('/api/todo/action',{tool:'todo_add',args:{}})).status,401);assert.equal((await fetch(base+'/todo/',{redirect:'manual'})).status,303);assert.equal((await rpc('tools/list',{},'wrong')).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0],headers={cookie,origin:config.origin};
 assert.equal((await fetch(base+'/todo/',{headers})).status,200);
 const args={requestId:randomUUID(),items:[{title:'买鸡蛋',note:'只在详情里'}]};assert.equal((await post('/api/todo/action',{tool:'todo_add',args},{cookie,origin:'https://evil.example'})).status,403);
 const created=await (await post('/api/todo/action',{tool:'todo_add',args},headers)).json(),id=created.items[0].id;
 const listed=await (await rpc('tools/call',{name:'todo_list',arguments:{}})).json();assert.equal(listed.result.isError,false);assert.equal(JSON.parse(listed.result.content[0].text).items[0].id,id);
 const changed=await (await rpc('tools/call',{name:'todo_update',arguments:{id,expectedVersion:1,requestId:randomUUID(),changes:{done:true}}})).json();assert.equal(changed.result.isError,false);
 assert.equal((await (await fetch(base+'/api/todo/state?status=done',{headers})).json()).total,1);
 assert.equal((await (await fetch(base+'/api/todo/item?id='+id,{headers})).json()).note,'只在详情里');assert.equal((await (await fetch(base+'/api/todo/backup',{headers})).json()).items[0].done,true);
 assert.equal((await fetch(base+'/api/todo/state?limit=',{headers})).status,400);assert.equal((await fetch(base+'/api/todo/state?limit=10&limit=20',{headers})).status,400);
 const tools=(await (await rpc('tools/list',{})).json()).result.tools;for(const tool of TODO_TOOLS)assert.ok(tools.some(t=>t.name===tool.name));assert.ok(tools.some(t=>t.name==='fridge_inspect'));
 assert.equal(store.snapshot().revision,0);assert.equal((await fetch(base+'/health')).status,200);
});

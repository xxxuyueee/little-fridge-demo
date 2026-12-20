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
import { mkdtemp, rm, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStore, initialState, TOOLS } from '../store.mjs';
import { createBackup, parseBackup } from '../backup.mjs';
import { storageDirectory } from '../storage.mjs';
import { createFridgeServer } from '../http.mjs';
const config={secret:'backup-test-mcp-secret-at-least-32',password:'backup-test-web-password-20-chars',origin:'https://fridge.example'};
const item={name:'迁移前的牛奶',quantity:1.0005,unit:'瓶',zone:'top',kind:'real',icon:'milk',expiresOn:'2027-01-01',note:'保留这一句。'};
async function directory(t){const dir=await mkdtemp(join(tmpdir(),'fridge-backup-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}
async function serve(t,store,options={}){
 const server=createFridgeServer({store,config,...options});server.listen(options.port||0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const login=await post('/session',{password:config.password},{origin:config.origin});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const headers={cookie,origin:config.origin};
 const rpc=async(method,params)=>{
  const response=await post('/mcp',{jsonrpc:'2.0',id:9,method,params},{authorization:'Bearer '+config.secret});assert.equal(response.status,200);return response.json();
 };
 return {server,base,post,cookie,headers,rpc};
}

test('old complete /api/state snapshots and new checked backups retain all values',async()=>{
 const source=await createStore({demo:true});
 const {item:food}=await source.perform('fridge_store_food',item);
 await source.perform('fridge_take_food',{id:food.id,quantity:1});
 await source.perform('fridge_move_magnet',{id:'demo-heart',x:.87,y:.13,rotation:24},'human');
 for(let i=0;i<20;i++)await source.perform('fridge_write_note',{id:'demo-note',text:`第${i}条日记\n涧 & 樾 <一起>。`},'human');
 const snapshot=source.snapshot();assert.equal(snapshot.foods.at(-1).quantity,.0005);
 const raw={...snapshot,zones:{},demo:true,preview:false};
 assert.deepEqual(parseBackup(raw).state,snapshot);
 const backup=createBackup(snapshot,'demo');assert.deepEqual(parseBackup(backup).state,snapshot);
 assert.equal(parseBackup(raw).counts.events,snapshot.events.length);
 assert.ok(snapshot.events.length>12);
 const altered=structuredClone(backup);altered.state.magnets[0].text='改过';assert.throws(()=>parseBackup(altered),/校验不一致/);
 assert.throws(()=>parseBackup({foods:snapshot.foods,magnets:snapshot.magnets,recentEvents:snapshot.events.slice(-12)}),/完整备份/);
});

test('malformed snapshots cannot be imported or silently normalized into data loss',()=>{
 const sample=initialState(true);
 for(const mutate of [
  s=>{s.version=2;},s=>{delete s.events;},s=>{s.foods[0].quantity=-1;},s=>{s.magnets[0].x=99;},
  s=>{s.foods[0].expiresOn='2026-02-30';},s=>{s.events[0].actor='administrator';},s=>{s.foods.push({...s.foods[0]});},
  s=>{s.revision=NaN;},s=>{s.foods[0].name='';},s=>{s.magnets[0].text={html:'not text'};},s=>{s.events[0].at='not-a-date';}
 ]){const bad=structuredClone(sample);mutate(bad);assert.throws(()=>parseBackup(bad));}
});

test('restore is one-time, queued, durable and never overwrites an existing fridge',async t=>{
 const dir=await directory(t),source=initialState(true);
 const target=await createStore({directory:dir});assert.equal(target.canRestore(),true);
 const outcomes=await Promise.allSettled([target.restore(source,0),target.restore(source,0)]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(target.canRestore(),false);assert.deepEqual(target.snapshot(),source);
 const restarted=await createStore({directory:dir});assert.deepEqual(restarted.snapshot(),source);assert.equal(restarted.canRestore(),false);
 await assert.rejects(restarted.restore(initialState(),source.revision),/不会被覆盖/);
 assert.deepEqual(restarted.snapshot(),source);
 const another=await createStore({directory:await directory(t)});await another.perform('fridge_store_food',item);
 await assert.rejects(another.restore(source,another.snapshot().revision),/不会被覆盖/);
});

test('failed migration write leaves memory unchanged and the source backup usable',async t=>{
 const dir=await directory(t),moved=dir+'-moved';t.after(()=>rm(moved,{recursive:true,force:true}));
 const target=await createStore({directory:dir}),empty=target.snapshot(),backup=createBackup(initialState(true),'demo');
 await rename(dir,moved);await assert.rejects(target.restore(parseBackup(backup).state,0));
 assert.deepEqual(target.snapshot(),empty);assert.equal(target.canRestore(),true);
 await rename(moved,dir);await target.restore(parseBackup(backup).state,0);assert.deepEqual(target.snapshot(),backup.state);
});

test('existing state files, including unsupported versions, are not reset or replaced',async t=>{
 const dir=await directory(t);const bad={...initialState(),version:2};await writeFile(join(dir,'fridge.json'),JSON.stringify(bad));
 await assert.rejects(createStore({directory:dir}),/不支持的数据版本/);
});

test('backup and import endpoints require owner authentication and same-origin writes',async t=>{
 const target=await createStore({directory:await directory(t)});const app=await serve(t,target);
 const backup=createBackup(initialState(true),'demo');
 assert.equal((await fetch(app.base+'/api/backup')).status,401);
 assert.equal((await app.post('/api/import/validate',{backup})).status,401);
 assert.equal((await app.post('/api/import',{backup},{authorization:'Bearer '+config.secret,origin:config.origin})).status,401);
 assert.equal((await app.post('/api/import/validate',{backup},{cookie:app.cookie,origin:'https://evil.example'})).status,403);
 const checked=await (await app.post('/api/import/validate',{backup},app.headers)).json();assert.equal(checked.canImport,true);
 assert.equal((await app.post('/api/import',{backup,sha256:checked.sha256,expectedRevision:0},{cookie:app.cookie})).status,403);
 assert.equal((await app.post('/api/import',{backup,expectedRevision:0},app.headers)).status,400);
 assert.equal(target.snapshot().foods.length,0);
});

test('migration over HTTP preserves the old MCP secret, tools, owner session and contents after restart',async t=>{
 const source=await createStore({demo:true});await source.perform('fridge_write_note',{id:'demo-note',text:'升级之前写的，不要丢。'},'agent');
 await source.perform('fridge_move_magnet',{id:'demo-note',x:.66,y:.44,rotation:-14},'human');
 const original=source.snapshot();const raw={...original,demo:true,preview:false,zones:{}};
 const dir=await directory(t);let target=await createStore({directory:dir});let app=await serve(t,target);
 const oldCookie=app.cookie;const oldPort=app.server.address().port;
 const checked=await (await app.post('/api/import/validate',{backup:raw},app.headers)).json();assert.equal(checked.counts.events,original.events.length);
 const imported=await app.post('/api/import',{backup:raw,sha256:checked.sha256,expectedRevision:checked.targetRevision},app.headers);assert.equal(imported.status,200);
 assert.deepEqual(target.snapshot(),original);
 const toolsBefore=(await app.rpc('tools/list',{})).result.tools;assert.deepEqual(toolsBefore.map(t=>t.name),[...TOOLS,...TABLE_TOOLS,...MENU_TOOLS,...CORNER_TOOLS,...PUSH_TOOLS,...TODO_TOOLS,...TIME_TOOLS,...HEALTH_TOOLS,...FINANCE_TOOLS].map(t=>t.name));
 const downloaded=await fetch(app.base+'/api/backup',{headers:{cookie:oldCookie}});assert.equal(downloaded.status,200);assert.match(downloaded.headers.get('content-disposition'),/attachment; filename=/);
 assert.deepEqual(parseBackup(await downloaded.json()).state,original);
 app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));
 target=await createStore({directory:dir});app=await serve(t,target,{port:oldPort});
 const owner=await fetch(app.base+'/api/state',{headers:{cookie:oldCookie}});assert.equal(owner.status,200);const state=await owner.json();assert.deepEqual(state.foods,original.foods);assert.deepEqual(state.magnets,original.magnets);assert.deepEqual(state.events,original.events);
 assert.equal((await (await fetch(app.base+'/health')).json()).storage,'disk');
 const inspected=await app.rpc('tools/call',{name:'fridge_inspect',arguments:{area:'all'}});assert.equal(inspected.result.isError,false);assert.equal(JSON.parse(inspected.result.content[0].text).magnets[0].text,'升级之前写的，不要丢。');
 assert.deepEqual((await app.rpc('tools/list',{})).result.tools,toolsBefore);
 const again=await app.post('/api/import',{backup:raw,sha256:checked.sha256,expectedRevision:0},app.headers);assert.equal(again.status,409);assert.deepEqual(target.snapshot(),original);
});

test('shared demo can export and validate but cannot restore to its temporary memory',async t=>{
 const store=await createStore({demo:true}),app=await serve(t,store,{demoData:true});
 const downloaded=await fetch(app.base+'/api/backup',{headers:{cookie:app.cookie}});const backup=await downloaded.json();assert.equal(backup.sourceMode,'demo');
 const checked=await (await app.post('/api/import/validate',{backup},app.headers)).json();assert.equal(checked.canImport,false);
 assert.equal((await app.post('/api/import',{backup,sha256:checked.sha256,expectedRevision:0},app.headers)).status,409);
});

test('Render persistent startup rejects missing or misplaced disks; local use is unchanged',async()=>{
 assert.ok((await storageDirectory({})).endsWith('/state'));
 await assert.rejects(storageDirectory({RENDER:'true'}),/需要 FRIDGE_DATA_DIR/);
 await assert.rejects(storageDirectory({RENDER:'true',FRIDGE_DATA_DIR:'/tmp/fridge'}),/需要 FRIDGE_DATA_DIR/);
 await assert.rejects(storageDirectory({RENDER:'true',FRIDGE_DATA_DIR:'/var/data/fridge'},async()=>''),/没有检测到/);
 assert.equal(await storageDirectory({RENDER:'true',FRIDGE_DATA_DIR:'/var/data/fridge'},async()=> '12 1 0:42 / /var/data rw - ext4 /dev/vdb rw\n'),'/var/data/fridge');
});

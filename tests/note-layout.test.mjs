import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStore,initialState } from '../store.mjs';
import { createFridgeServer } from '../http.mjs';
import { createBackup,parseBackup } from '../backup.mjs';
import { noteCharacters,noteWritingError,fitNote } from '../public/note-policy.js';

test('40 graphemes and five-line budget handle Chinese, emoji and explicit newlines',()=>{
 assert.equal(noteWritingError('饭'.repeat(40)),'');
 assert.match(noteWritingError('饭'.repeat(41)),/40/);
 assert.equal(noteCharacters('👩‍❤️‍👩').length,1);
 assert.equal(noteWritingError('🍓'.repeat(40)),'');
 assert.equal(noteWritingError('一\n二\n三\n四\n五'),'');
 assert.match(noteWritingError('一\n二\n三\n四\n五\n六'),/换行/);
 assert.match(noteWritingError('饭'.repeat(33)+'\n好'),/换行/);
});

test('fitting uses largest working size and never drops below 12px',()=>{
 const element={style:{},clientWidth:102,clientHeight:96,scrollWidth:102,get scrollHeight(){return parseFloat(this.style.fontSize)>12.5?110:90;}};
 assert.equal(fitNote(element),true);assert.equal(element.style.fontSize,'12.5px');
 Object.defineProperty(element,'scrollHeight',{value:120});
 assert.equal(fitNote(element),false);assert.equal(element.style.fontSize,'12px');
});

test('both actors reject oversized new writing atomically; non-note styles keep their allowance',async()=>{
 const store=await createStore();
 for(const actor of ['human','agent']){
  const before=store.snapshot();
  await assert.rejects(store.perform('fridge_place_magnet',{label:'纸条',style:'note',text:'饭'.repeat(41)},actor),/40/);
  assert.deepEqual(store.snapshot(),before);
  const created=await store.perform('fridge_place_magnet',{label:'纸条',style:'note',text:'饭'.repeat(40)},actor);
  const saved=store.snapshot();
  await assert.rejects(store.perform('fridge_write_note',{id:created.item.id,text:'一\n二\n三\n四\n五\n六'},actor),/换行/);
  assert.deepEqual(store.snapshot(),saved);
 }
 await store.perform('fridge_place_magnet',{label:'票根',style:'ticket',text:'饭'.repeat(100)},'agent');
});

test('legacy long notes survive loading, backups, movement, title edits and restart',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fridge-layout-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const legacy=initialState(true);legacy.magnets[0].text='留'.repeat(120);
 await writeFile(join(dir,'fridge.json'),JSON.stringify(legacy));
 const store=await createStore({directory:dir});
 assert.equal(store.snapshot().magnets[0].text,legacy.magnets[0].text);
 const id=legacy.magnets[0].id;
 await store.perform('fridge_move_magnet',{id,x:.6,y:.7,rotation:10},'human');
 await store.perform('fridge_write_note',{id,label:'改个名字',text:legacy.magnets[0].text},'human');
 assert.equal(parseBackup(createBackup(store.snapshot(),'persistent')).state.magnets[0].text,legacy.magnets[0].text);
 assert.equal((await createStore({directory:dir})).snapshot().magnets[0].text,legacy.magnets[0].text);
 await assert.rejects(store.perform('fridge_write_note',{id,text:'新'.repeat(41)},'agent'),/40/);
 await store.perform('fridge_write_note',{id,text:'新'.repeat(40)},'agent');
});

test('authenticated web and MCP enforce the same new-writing limit',async t=>{
 const config={secret:'layout-secret-at-least-32-characters',password:'layout-password-at-least-20',origin:'https://fridge.example'};
 const store=await createStore(),server=createFridgeServer({store,config});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const args={label:'纸条',style:'note',text:'饭'.repeat(41)};
 assert.equal((await post('/api/action',{tool:'fridge_place_magnet',args})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin});const cookie=login.headers.get('set-cookie').split(';')[0];
 const web=await post('/api/action',{tool:'fridge_place_magnet',args},{cookie,origin:config.origin});assert.equal(web.status,400);assert.match((await web.json()).error,/40/);
 const call={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'fridge_place_magnet',arguments:args}};
 assert.equal((await post('/mcp',call)).status,401);
 const mcp=await post('/mcp',call,{authorization:'Bearer '+config.secret});assert.equal((await mcp.json()).result.isError,true);
 assert.equal(store.snapshot().magnets.length,0);
 const asset=await fetch(base+'/note-policy.js');assert.equal(asset.status,200);assert.match(asset.headers.get('content-type'),/javascript/);
});

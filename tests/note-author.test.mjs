import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createStore,initialState,validateState } from '../store.mjs';
import { createBackup,parseBackup } from '../backup.mjs';
import { createFridgeServer } from '../http.mjs';
const config={secret:'note-author-test-secret-at-least-32',password:'note-author-password-20-characters',origin:'https://fridge.example'};
const paper={label:'一张便条',style:'note',text:'好好吃饭。'};

test('actual transport author controls handwriting; moving, rotating and unchanged text preserve it',async()=>{
 const store=await createStore();
 const mine=await store.perform('fridge_place_magnet',paper,'human');assert.equal(mine.item.textAuthor,'human');
 const his=await store.perform('fridge_place_magnet',{...paper,label:'另一张'},'agent');assert.equal(his.item.textAuthor,'agent');
 await assert.rejects(store.perform('fridge_place_magnet',{...paper,textAuthor:'human'},'agent'));
 await store.perform('fridge_move_magnet',{id:mine.item.id,x:.6,y:.7,rotation:12},'agent');assert.equal(store.snapshot().magnets[0].textAuthor,'human');
 await store.perform('fridge_write_note',{id:mine.item.id,text:'我给你留着呢。'},'agent');assert.equal(store.snapshot().magnets[0].textAuthor,'agent');
 await store.perform('fridge_write_note',{id:mine.item.id,text:'我给你留着呢。',label:'只改了标题'},'human');assert.equal(store.snapshot().magnets[0].textAuthor,'agent');
 await store.perform('fridge_write_note',{id:mine.item.id,text:'看到了。'},'human');assert.equal(store.snapshot().magnets[0].textAuthor,'human');
});

test('legacy backups keep their original checksum; unknown authors are not guessed',async t=>{
 const legacy=initialState(true);for(const m of legacy.magnets)delete m.textAuthor;
 const canonical=validateState(legacy);assert.ok(canonical.magnets.every(m=>!Object.hasOwn(m,'textAuthor')));
 const oldBackup={format:'little-fridge-backup',backupVersion:1,sha256:createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),state:canonical};
 assert.deepEqual(parseBackup(oldBackup).state,legacy);
 const dir=await mkdtemp(join(tmpdir(),'fridge-author-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(join(dir,'fridge.json'),JSON.stringify(legacy));const store=await createStore({directory:dir});
 assert.equal(store.snapshot().magnets[0].textAuthor,undefined);
 const before=store.snapshot();await assert.rejects(store.setNoteAuthor('demo-note','agent',before.revision+1));assert.deepEqual(store.snapshot(),before);
 await store.setNoteAuthor('demo-note','agent',before.revision);assert.equal(store.snapshot().magnets[0].text,legacy.magnets[0].text);
 assert.equal(store.snapshot().magnets[0].textAuthor,'agent');
 const restarted=await createStore({directory:dir});assert.deepEqual(restarted.snapshot(),store.snapshot());
 assert.equal(parseBackup(createBackup(store.snapshot(),'persistent')).state.magnets[0].textAuthor,'agent');
});

test('owner attribution requires a login and same origin, while MCP cannot impersonate a human',async t=>{
 const store=await createStore({demo:true}),server=createFridgeServer({store,config,demoData:true});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const choice={id:'demo-note',author:'human',expectedRevision:0};
 assert.equal((await post('/api/note-author',choice)).status,401);
 assert.equal((await post('/api/note-author',choice,{authorization:'Bearer '+config.secret,origin:config.origin})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin});const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await post('/api/note-author',choice,{cookie,origin:'https://evil.example'})).status,403);
 assert.equal((await post('/api/note-author',choice,{cookie,origin:config.origin})).status,200);
 const res=await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'fridge_write_note',arguments:{id:'demo-note',text:'涧重新写了。'}}},{authorization:'Bearer '+config.secret});
 assert.equal((await res.json()).result.isError,false);assert.equal(store.snapshot().magnets[0].textAuthor,'agent');
});

test('local WOFF2 files have binary MIME and versioned caching',async t=>{
 const server=createFridgeServer({store:await createStore({demo:true}),demo:true});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 for(const name of ['yue-hand-v1.woff2','jian-hand-v1.woff2']){
  const response=await fetch(`http://127.0.0.1:${server.address().port}/fonts/${name}`);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'font/woff2');assert.match(response.headers.get('cache-control'),/immutable/);
  const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,4).toString(),'wOF2');
 }
});

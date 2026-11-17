import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,rename,mkdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import webpush from 'web-push';
import {createPush,PUSH_DEFAULTS,validEndpoint} from '../push.mjs';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
const sub=()=>({endpoint:'https://web.push.apple.com/'+randomUUID(),keys:{p256dh:webpush.generateVAPIDKeys().publicKey,auth:randomBytes(16).toString('base64url')}});
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'fridge-push-'));t.after(()=>rm(dir,{recursive:true,force:true}));return {dir,env:{FRIDGE_DATA_DIR:dir,FRIDGE_PUSH_ENABLED:'true',FRIDGE_PUBLIC_ORIGIN:'https://fridge.example'}};}
test('push subscriptions, keys and delivery reservations survive restart; bell UUID never sends twice',async t=>{
 const f=await fixture(t),s=sub();let calls=0;const push=createPush({...f,now:()=>Date.parse('2026-11-16T20:00Z'),send:async(subscription,payload,opts)=>{calls++;assert.equal(subscription.endpoint,s.endpoint);assert.equal(opts.timeout,8000);assert.equal(opts.TTL,300);assert.equal(opts.vapidDetails.subject,'https://fridge.example');assert.equal(JSON.parse(payload).body,'涧给你留了消息，回家看看。');}});
 const config=await push.config();assert.equal(config.publicKey.length,87);assert.doesNotMatch(JSON.stringify(config),/privateKey|endpoint|auth/);await push.subscribe(s);const requestId=randomUUID();assert.equal((await push.perform('fridge_ring_bell',{requestId})).accepted,1);assert.equal((await push.perform('fridge_ring_bell',{requestId})).duplicate,true);assert.equal(calls,1);
 const restart=createPush({...f,send:async()=>{calls++;throw Error('No replay');}});assert.equal((await restart.config()).publicKey,config.publicKey);await restart.perform('fridge_ring_bell',{requestId});assert.equal(calls,1);await restart.unsubscribe(s.endpoint);assert.equal((await restart.device(s.endpoint)).subscribed,false);
 await assert.rejects(push.perform('fridge_ring_bell',{requestId:randomUUID(),text:'private'}),{status:400});
});
test('endpoint/key validation blocks SSRF and malformed subscriptions before any external call',async t=>{
 const f=await fixture(t);let calls=0;const p=createPush({...f,send:async()=>calls++});
 for(const endpoint of ['http://web.push.apple.com/x','https://127.0.0.1/x','https://web.push.apple.com.evil.test/x','https://web.push.apple.com:8443/x','https://user:pw@web.push.apple.com/x','https://fcm.googleapis.com/x#fragment','https://localhost/x','https://web.push.apple.com@127.0.0.1/x'])assert.throws(()=>validEndpoint(endpoint));
 for(const s of [{...sub(),keys:{auth:'a',p256dh:'b'}},{...sub(),endpoint:'https://127.0.0.1/secret'},{...sub(),keys:{auth:randomBytes(16).toString('base64url'),p256dh:randomBytes(65).toString('base64url')}}])await assert.rejects(p.subscribe(s));assert.equal(calls,0);
});
test('per-device category, quiet hours, test override, and persistent concurrent bell rate limits',async t=>{
 const f=await fixture(t),s=sub();let calls=0,clock=Date.parse('2026-11-17T06:30Z');const p=createPush({...f,now:()=>clock,send:async()=>calls++});await p.subscribe(s);
 assert.equal((await p.perform('fridge_ring_bell',{requestId:randomUUID()})).skipped,1);assert.equal(calls,0);await p.test(s.endpoint,randomUUID());assert.equal(calls,1);
 await p.settings(s.endpoint,{...PUSH_DEFAULTS,enabled:false});await p.test(s.endpoint,randomUUID());assert.equal(calls,1);
 clock+=13*3600000;await p.settings(s.endpoint,{...PUSH_DEFAULTS,quiet:false});const results=await Promise.allSettled(Array.from({length:7},()=>p.perform('fridge_ring_bell',{requestId:randomUUID()})));assert.equal(results.filter(r=>r.status==='fulfilled').length,6);assert.equal(calls,7);assert.equal(results.find(r=>r.status==='rejected').reason.status,429);
 const restart=createPush({...f,now:()=>clock});await assert.rejects(restart.perform('fridge_ring_bell',{requestId:randomUUID()}),{status:429});
});
test('date and meal reminders deduplicate across restart; recorded meals skip reminder; no inventory mutation',async t=>{
 const f=await fixture(t),s=sub(),foods=[{kind:'real',quantity:1,expiresOn:'2026-11-17'},{kind:'imagined',quantity:1,expiresOn:'2026-11-16'}],store={snapshot:()=>({foods:structuredClone(foods)})};let clock=Date.parse('2026-11-16T16:30Z'),calls=[];const p=createPush({...f,store,now:()=>clock,send:async(s,payload)=>calls.push(JSON.parse(payload))});await p.subscribe(s);await p.settings(s.endpoint,{...PUSH_DEFAULTS,expiry:true,feeding:true,expiryTime:'08:30'});
 const feed={requestId:randomUUID(),slot:'breakfast'};await p.feed(feed);await p.feed(feed);assert.equal((await p.inspect()).records.length,1);await p.tick();assert.deepEqual(calls.map(c=>c.type),['expiry']);await p.tick();assert.equal(calls.length,1);
 clock=Date.parse('2026-11-17T02:30Z');await p.tick();assert.equal(calls.at(-1).type,'feeding');assert.equal(calls.length,2);
 const reloaded=createPush({...f,store,now:()=>clock,send:async()=>calls.push('bad')});await reloaded.tick();assert.equal(calls.length,2);assert.equal(foods[0].quantity,1);assert.equal(foods[1].quantity,1);
 clock=Date.parse('2026-11-17T16:30Z');await p.tick();assert.equal(calls.filter(c=>c.type==='feeding').length,2);
});
test('expired subscriptions are removed; failures and restart never auto retry unknown delivery outcomes',async t=>{
 const f=await fixture(t),s=sub();let calls=0;const p=createPush({...f,send:async()=>{calls++;throw Object.assign(Error('private-provider-body'),{statusCode:410});}});await p.subscribe(s);const requestId=randomUUID();const result=await p.test(s.endpoint,requestId);assert.equal(result.expired,1);assert.equal((await p.device(s.endpoint)).subscribed,false);assert.doesNotMatch(JSON.stringify(result),/private/);await p.test(s.endpoint,requestId);assert.equal(calls,1);
 const s2=sub();await p.subscribe(s2);const raw=JSON.parse(await readFile(join(f.dir,'push','state.json')));raw.receipts.push({key:'event:test:'+requestId+'-unknown',at:new Date().toISOString(),status:'reserved'});await writeFile(join(f.dir,'push','state.json'),JSON.stringify(raw));const restart=createPush({...f,send:async()=>{throw Error('Do not replay on config');}});await restart.config();
});
test('corrupt keys or state fail closed; lost keys are not regenerated for existing subscriptions',async t=>{
 const f=await fixture(t),p=createPush(f);await p.subscribe(sub());const keyFile=join(f.dir,'push','vapid.json'),original=await readFile(keyFile);await writeFile(keyFile,'broken');await assert.rejects(createPush(f).config(),{status:503});assert.equal(await readFile(keyFile,'utf8'),'broken');await unlink(keyFile);await assert.rejects(createPush(f).config(),{status:503});await writeFile(keyFile,original);await writeFile(join(f.dir,'push','state.json'),'broken');await assert.rejects(createPush(f).config(),{status:503});
});
test('reservation storage failure prevents external delivery',async t=>{
 const f=await fixture(t);let calls=0;const p=createPush({...f,send:async()=>calls++}),s=sub();await p.subscribe(s);const path=join(f.dir,'push','state.json');await rename(path,path+'.old');await mkdir(path);await assert.rejects(p.test(s.endpoint,randomUUID()));assert.equal(calls,0);
});
test('automatic note and dish notices deduplicate, omit contents and cannot leak diary text',async t=>{
 const f=await fixture(t);let payloads=[];const p=createPush({...f,send:async(s,p)=>payloads.push(p)}),s=sub();await p.subscribe(s);await p.settings(s.endpoint,{...PUSH_DEFAULTS,notes:true,dishes:true,quiet:false});
 await p.after('fridge_place_magnet',{revision:8,item:{text:'private note marker'}});await p.after('fridge_place_magnet',{revision:8});const dish={id:randomUUID(),status:'ready',text:'private taste marker'};await p.after('table_serve',dish);await p.after('table_serve',dish);await p.after('corner_diary_write',{text:'private diary marker'});assert.equal(payloads.length,2);assert.doesNotMatch(payloads.join(''),/private/);
});
test('owner/API/MCP access controls, static worker scope, and original fridge API remain intact',async t=>{
 const f=await fixture(t),store=await createStore({directory:f.dir}),config={origin:'https://fridge.example',password:'web-password-at-least-20-characters',secret:'mcp-secret-at-least-32-characters'},push=createPush({...f,store,send:async()=>{}}),server=createFridgeServer({store,config,push});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await fetch(base+'/notifications/',{redirect:'manual'})).status,303);assert.equal((await fetch(base+'/api/push/config')).status,401);assert.equal((await post('/api/push/subscribe',{subscription:sub()},{origin:config.origin})).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await post('/api/push/subscribe',{subscription:sub()},{cookie,origin:'https://evil.example'})).status,403);
 const info=await (await fetch(base+'/api/push/config',{headers:{cookie}})).json();assert.equal(info.ready,true);assert.doesNotMatch(JSON.stringify(info),/privateKey/);const s=sub();assert.equal((await post('/api/push/subscribe',{subscription:s},{cookie,origin:config.origin})).status,200);
 assert.equal((await post('/api/push/ring',{requestId:randomUUID()},{cookie,origin:config.origin})).status,404);
 const rpc={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'fridge_ring_bell',arguments:{requestId:randomUUID()}}};assert.equal((await post('/mcp',rpc)).status,401);assert.equal((await (await post('/mcp',rpc,{Authorization:'Bearer '+config.secret})).json()).result.isError,false);
 const worker=await fetch(base+'/sw.js');assert.equal(worker.status,200);assert.match(worker.headers.get('content-type'),/javascript/);assert.doesNotMatch(await worker.text(),/caches\.open|privateKey/);const manifest=await (await fetch(base+'/manifest.webmanifest')).json();assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'/');assert.equal(store.snapshot().revision,0);assert.equal((await fetch(base+'/health')).status,200);
});
test('unknown send outcome is not retried after restart; a durable reserved receipt is sufficient',async t=>{
 const f=await fixture(t),s=sub();let calls=0;const p=createPush({...f,send:async()=>{calls++;throw Error('timeout-private-body');}});await p.subscribe(s);const requestId=randomUUID();assert.equal((await p.test(s.endpoint,requestId)).failed,1);const restart=createPush({...f,send:async()=>calls++});assert.equal((await restart.test(s.endpoint,requestId)).duplicate,true);assert.equal(calls,1);
 const file=join(f.dir,'push','state.json'),state=JSON.parse(await readFile(file)),pending=randomUUID();state.receipts.push({key:'event:test:'+pending,at:new Date().toISOString(),status:'reserved'});await writeFile(file,JSON.stringify(state));const interrupted=createPush({...f,send:async()=>calls++});assert.equal((await interrupted.test(s.endpoint,pending)).duplicate,true);assert.equal(calls,1);
});
test('worker displays fallback notification and restricts notification clicks to local approved pages',async()=>{
 const vm=await import('node:vm'),code=await readFile(new URL('../public/sw.js',import.meta.url),'utf8'),handlers={},shown=[],opened=[];
 const self={location:{origin:'https://fridge.example'},addEventListener:(name,fn)=>handlers[name]=fn,registration:{showNotification:async(title,options)=>shown.push({title,...options})},clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
 vm.runInNewContext(code,{self,URL,Set});let promise;handlers.push({data:{json:()=>({body:'hello',url:'https://evil.example'})},waitUntil:p=>promise=p});await promise;assert.equal(shown[0].data.url,'/');handlers.push({data:{json:()=>{throw Error('invalid');}},waitUntil:p=>promise=p});await promise;assert.equal(shown[1].body,'小冰箱有新的消息。');handlers.notificationclick({notification:{data:{url:'https://evil.example'},close(){}},waitUntil:p=>promise=p});await promise;assert.deepEqual(opened,['https://fridge.example/']);assert.equal(handlers.fetch,undefined);
});

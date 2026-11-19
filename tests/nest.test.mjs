import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import webpush from 'web-push';
import {createNest,NEST_COPY,NEST_MODES} from '../nest.mjs';
import {createCorner} from '../corner.mjs';
import {createPush,PUSH_DEFAULTS} from '../push.mjs';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
async function fixture(t){const directory=await mkdtemp(join(tmpdir(),'fridge-nest-'));t.after(()=>rm(directory,{recursive:true,force:true}));return {directory,env:{FRIDGE_DATA_DIR:directory,FRIDGE_PUSH_ENABLED:'true',FRIDGE_PUBLIC_ORIGIN:'https://fridge.example'}};}
const set=(n,mode,expectedRevision,actor='agent',requestId=randomUUID())=>n.perform('corner_nest_set',{mode,expectedRevision,requestId},actor);
const end=(n,expectedRevision,actor='agent',requestId=randomUUID())=>n.perform('corner_nest_end',{expectedRevision,requestId},actor);
const sub=()=>({endpoint:'https://web.push.apple.com/'+randomUUID(),keys:{p256dh:webpush.generateVAPIDKeys().publicKey,auth:randomBytes(16).toString('base64url')}});
test('all three modes use each author’s exact copy, whoever ends supplies the ending',async t=>{
 const f=await fixture(t),nest=createNest(f);let revision=0;assert.equal((await nest.inspect()).active,false);
 for(const actor of ['human','agent'])for(const mode of ['lean','nest','sleep']){const started=await set(nest,mode,revision++,actor);assert.equal(started.lastEvent.text,NEST_COPY[actor][mode]);assert.equal(started.lastEvent.invitation,NEST_COPY[actor].push[mode]);assert.equal(started.active,true);const ended=await end(nest,revision++,actor);assert.equal(ended.lastEvent.text,NEST_COPY[actor].end[mode]);assert.equal(ended.active,false);assert.equal(ended.mode,null);assert.equal(ended.guidance,null);}
 assert.equal(NEST_COPY.human.sleep,'我困困了...');assert.equal(NEST_COPY.agent.nest,'我接着你。什么都不用做。');
 const started=await set(nest,'nest',revision++,'agent');const ended=await end(nest,revision++,'human');assert.equal(ended.lastEvent.text,'不想窝了😾');assert.equal(started.lastEvent.text,'我接着你。什么都不用做。');
});
test('no expiry or timer: restart and long passage of time keep the same active nest',async t=>{
 const f=await fixture(t);let clock=Date.parse('2026-11-17T18:00Z');const n=createNest({...f,now:()=>clock}),first=await set(n,'nest',0,'human');clock+=365*86400000;
 const restarted=createNest({...f,now:()=>clock}),state=await restarted.inspect();assert.equal(state.active,true);assert.equal(state.startedAt,first.startedAt);assert.equal(state.revision,1);
 const changed=await set(restarted,'sleep',1);assert.equal(changed.startedAt,first.startedAt);assert.equal(changed.lastEvent.text,'闭眼。我在。');assert.equal((await end(restarted,2)).lastEvent.text,'好了。起来了。');assert.equal((await createNest(f).inspect()).active,false);
});
test('durable request replay and versions prevent double invitation and stale endings',async t=>{
 const f=await fixture(t),nest=createNest(f),requestId=randomUUID(),original=await set(nest,'lean',0,'agent',requestId);const replay=await set(createNest(f),'lean',0,'agent',requestId);assert.deepEqual(replay,{...original,duplicate:true});await assert.rejects(set(nest,'nest',0,'agent',requestId),{status:409});
 const outcomes=await Promise.allSettled([set(nest,'nest',1),end(nest,1,'human')]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(outcomes.find(r=>r.status==='rejected').reason.status,409);assert.equal((await nest.inspect()).revision,2);
 await assert.rejects(end(nest,1),{status:409});assert.equal((await nest.inspect()).revision,2);
});
test('invalid operations, corrupt storage and failed writes preserve original state',async t=>{
 const f=await fixture(t),nest=createNest(f);for(const args of [{mode:['lean'],requestId:randomUUID(),expectedRevision:0},{mode:{},requestId:randomUUID(),expectedRevision:0},{mode:'other',requestId:randomUUID(),expectedRevision:0},{mode:'lean',requestId:'x',expectedRevision:0},{mode:'lean',requestId:randomUUID(),expectedRevision:-1},{mode:'lean',requestId:randomUUID(),expectedRevision:0,text:'override'},{mode:'lean',requestId:randomUUID()}])await assert.rejects(nest.perform('corner_nest_set',args),{status:400});
 await assert.rejects(end(nest,0),{status:409});assert.equal((await nest.inspect()).revision,0);
 const moved=f.directory+'-moved';t.after(()=>rm(moved,{recursive:true,force:true}));await rename(f.directory,moved);await writeFile(f.directory,'blocked');await assert.rejects(set(nest,'nest',0),{status:503});assert.equal((await nest.inspect()).revision,0);await rm(f.directory);await rename(moved,f.directory);
 await set(nest,'nest',0);const file=join(f.directory,'corner-nest.json');await writeFile(file,'broken');await assert.rejects(createNest(f).inspect(),{status:503});assert.equal(await readFile(file,'utf8'),'broken');
});
test('agent invitations follow bell preferences, quiet hours and durable push dedup; human invites do not push',async t=>{
 const f=await fixture(t),sent=[],s=sub(),now=()=>Date.parse('2026-11-17T20:00Z'),push=createPush({...f,now,send:async(s,p)=>sent.push(JSON.parse(p))}),nest=createNest({...f,now});await push.subscribe(s);
 let result=await set(nest,'lean',0,'agent');await push.after('corner_nest_set',result);assert.equal(sent[0].body,'涧想靠靠 🤍');assert.equal(sent[0].url,'/corner/#nest');await push.after('corner_nest_set',result);assert.equal(sent.length,1);
 const replay=await set(nest,'lean',0,'agent',result.lastEvent.id);await push.after('corner_nest_set',replay);assert.equal(sent.length,1);
 result=await set(nest,'nest',1,'human');await push.after('corner_nest_set',result);assert.equal(sent.length,1);
 await push.settings(s.endpoint,{...PUSH_DEFAULTS,bell:false});await push.after('corner_nest_set',await set(nest,'sleep',2));assert.equal(sent.length,1);
 const quietPush=createPush({...f,now:()=>Date.parse('2026-11-18T07:00Z'),send:async(s,p)=>sent.push(JSON.parse(p))});await quietPush.settings(s.endpoint,{...PUSH_DEFAULTS});await quietPush.after('corner_nest_set',await set(nest,'nest',3));assert.equal(sent.length,1);
 const restarted=createPush({...f,now,send:async(s,p)=>sent.push(JSON.parse(p))});await restarted.after('corner_nest_set',await set(nest,'sleep',4));assert.equal(sent.at(-1).body,'涧想睡睡 🤍');
 const disabled=createPush({env:{}});await disabled.after('corner_nest_set',await set(nest,'nest',5));assert.equal((await nest.inspect()).active,true);
});
test('invitations share existing bell frequency limit, failures never roll back saved state',async t=>{
 const f=await fixture(t),s=sub(),sent=[],now=()=>Date.parse('2026-11-17T20:00Z'),push=createPush({...f,now,send:async(s,p)=>sent.push(JSON.parse(p))}),nest=createNest({...f,now});await push.subscribe(s);
 for(let i=0;i<6;i++)await push.perform('fridge_ring_bell',{requestId:randomUUID()});assert.equal(sent.length,6);await push.after('corner_nest_set',await set(nest,'nest',0));assert.equal(sent.length,6);assert.equal((await nest.inspect()).active,true);
 const g=await fixture(t),n=createNest(g),broken=createPush({...g,now,send:async()=>{throw Error('network');}});await broken.subscribe(sub());const state=await set(n,'sleep',0);await broken.after('corner_nest_set',state);assert.equal((await createNest(g).inspect()).mode,'sleep');
});
test('authenticated webpage and MCP share nest; web actions cannot read diary or impersonate agent',async t=>{
 const f=await fixture(t),corner=createCorner(f),store=await createStore({directory:f.directory}),config={origin:'https://fridge.example',password:'owner-password-at-least-twenty-characters',secret:'mcp-secret-at-least-thirty-two-characters'},server=createFridgeServer({store,config,corner,weather:{read:async()=>({available:false})}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port,post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await fetch(base+'/api/corner/nest')).status,401);assert.equal((await post('/api/corner/nest',{})).status,401);const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0],headers={cookie,origin:config.origin};
 const data={tool:'corner_nest_set',args:{mode:'nest',requestId:randomUUID(),expectedRevision:0}};assert.equal((await post('/api/corner/nest',data,{cookie,origin:'https://other.example'})).status,403);assert.equal((await post('/api/corner/nest',{...data,args:{...data.args,actor:'agent'}},headers)).status,400);
 const saved=await (await post('/api/corner/nest',data,headers)).json();assert.equal(saved.lastEvent.actor,'human');assert.equal(saved.lastEvent.text,'可以窝窝吗🥺👉👈');
 const rpc=(name,args,secret=config.secret)=>post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},{authorization:'Bearer '+secret});assert.equal((await rpc('corner_nest_inspect',{},'wrong')).status,401);
 assert.equal((await rpc('corner_nest_guidance',{},'wrong')).status,401);
 const guidance=await (await rpc('corner_nest_guidance',{})).json();assert.equal(guidance.result.isError,false);assert.deepEqual(JSON.parse(guidance.result.content[0].text),{active:true,mode:'nest',guidance:NEST_MODES.nest.guidance});
 const read=await (await rpc('corner_nest_inspect',{})).json();assert.equal(JSON.parse(read.result.content[0].text).lastEvent.invitation,'樾想窝窝💓');
 await rpc('corner_nest_set',{mode:'sleep',expectedRevision:1,requestId:randomUUID()});assert.equal((await (await fetch(base+'/api/corner/nest',{headers})).json()).lastEvent.text,'闭眼。我在。');
 await corner.perform('corner_diary_write',{requestId:randomUUID(),text:'secret-diary-marker'});assert.equal((await post('/api/corner/nest',{tool:'corner_diary_read',args:{}},headers)).status,400);assert.doesNotMatch(await (await fetch(base+'/api/corner/nest',{headers})).text(),/secret-diary|entries/);assert.equal((await fetch(base+'/api/corner/diary',{headers})).status,404);
 assert.equal((await (await rpc('fridge_inspect',{})).json()).result.isError,false);assert.equal(store.snapshot().revision,0);assert.equal((await fetch(base+'/health')).status,200);
 const sw=await (await fetch(base+'/sw.js')).text();assert.match(sw,/'\/corner\/#nest'/);assert.doesNotMatch(sw,/caches\.open/);
});

test('guidance-only tool returns the current instruction without metadata or writes',async t=>{
 const f=await fixture(t),nest=createNest(f),read=()=>nest.perform('corner_nest_guidance',{});
 assert.deepEqual(await read(),{active:false,mode:null,guidance:null});await assert.rejects(readFile(join(f.directory,'corner-nest.json')),{code:'ENOENT'});
 let revision=0;
 for(const mode of ['lean','nest','sleep']){
  await set(nest,mode,revision++,'human');const before=await readFile(join(f.directory,'corner-nest.json'),'utf8');
  assert.deepEqual(await read(),{active:true,mode,guidance:NEST_MODES[mode].guidance});
  assert.deepEqual(await createNest(f).perform('corner_nest_guidance',{}),{active:true,mode,guidance:NEST_MODES[mode].guidance});
  assert.equal(await readFile(join(f.directory,'corner-nest.json'),'utf8'),before);
 }
 await assert.rejects(nest.perform('corner_nest_guidance',{mode:'lean'}),{status:400});
 await end(nest,revision);assert.deepEqual(await read(),{active:false,mode:null,guidance:null});
});

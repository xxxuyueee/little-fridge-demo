import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,rename,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import webpush from 'web-push';
import {createPush,PUSH_DEFAULTS} from '../push.mjs';
import {ROUTINE_DEFAULTS,validateRoutines,routineText} from '../routine-schedule.mjs';
import {createFridgeServer} from '../http.mjs';
import {createStore} from '../store.mjs';
const sub=()=>({endpoint:'https://web.push.apple.com/'+randomUUID(),keys:{p256dh:webpush.generateVAPIDKeys().publicKey,auth:randomBytes(16).toString('base64url')}});
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'routine-'));t.after(()=>rm(dir,{recursive:true,force:true}));let clock=Date.parse('2026-12-11T18:00Z'),sent=[];const env={FRIDGE_DATA_DIR:dir,FRIDGE_PUSH_ENABLED:'true',FRIDGE_PUBLIC_ORIGIN:'https://fridge.example'},push=createPush({env,now:()=>clock,send:async(s,p)=>sent.push({endpoint:s.endpoint,...JSON.parse(p)})}),s=sub();await push.subscribe(s);return {dir,env,push,s,sent,now:()=>clock,time:value=>clock=Date.parse(value)};}
const plans=()=>{const p=structuredClone(ROUTINE_DEFAULTS);for(const k of Object.keys(p))p[k]={enabled:true,times:['10:00'],days:[5],texts:[k+' one',k+' two']};return p;};
const save=(f,schedules,other={})=>f.push.saveRoutines({endpoint:f.s.endpoint,requestId:randomUUID(),expectedRevision:0,schedules,...other});
test('legacy subscriptions retain defaults, preferences, keys and feeds; new schedules survive restart with idempotent save',async t=>{
 const f=await fixture(t),key=await readFile(join(f.dir,'push/vapid.json'),'utf8'),before=await f.push.device(f.s.endpoint),first=await f.push.routines(f.s.endpoint);assert.deepEqual(first,{revision:0,schedules:ROUTINE_DEFAULTS,timezone:'America/Los_Angeles'});first.schedules.water.enabled=true;assert.equal((await f.push.routines(f.s.endpoint)).schedules.water.enabled,false);
 const raw={endpoint:f.s.endpoint,requestId:randomUUID(),expectedRevision:0,schedules:plans()};assert.deepEqual(await f.push.saveRoutines(raw),{revision:1});assert.deepEqual(await f.push.saveRoutines(raw),{revision:1});await assert.rejects(f.push.saveRoutines({...raw,schedules:ROUTINE_DEFAULTS}),{status:409});await assert.rejects(save(f,plans()),{status:409});
 const restarted=createPush({env:f.env,now:f.now,send:async()=>{throw Error('reads must not send');}});assert.equal((await restarted.routines(f.s.endpoint)).revision,1);assert.deepEqual(await restarted.saveRoutines(raw),{revision:1});assert.equal(await readFile(join(f.dir,'push/vapid.json'),'utf8'),key);assert.deepEqual((await restarted.device(f.s.endpoint)).prefs,before.prefs);assert.deepEqual((await restarted.inspect()).records,[]);
});
test('invalid or incomplete schedules never write; blank approved copy cannot be enabled',async t=>{
 const f=await fixture(t),before=await readFile(join(f.dir,'push/state.json'),'utf8');const cases=[p=>p.water.texts=[],p=>p.water.texts=['x'.repeat(101)],p=>p.water.times=['25:00'],p=>p.water.times=['10:00','10:00'],p=>p.water.times=Array(9).fill('10:00'),p=>p.water.days=[7],p=>p.water.days=[1,1],p=>p.water.enabled='true',p=>p.water.extra=true,p=>p.water.texts=[' '],p=>p.extra=p.water];
 for(const mutate of cases){const p=plans();mutate(p);await assert.rejects(save(f,p),{status:400});}assert.equal(await readFile(join(f.dir,'push/state.json'),'utf8'),before);assert.deepEqual(validateRoutines(ROUTINE_DEFAULTS),ROUTINE_DEFAULTS);
});
test('three kinds deliver rotating saved copy once per slot, including after restart; no model call or inventory change',async t=>{
 const f=await fixture(t),p=plans();await save(f,p);await f.push.tick();await f.push.tick();assert.equal(f.sent.length,3);for(const kind of ['water','cooking','teeth'])assert.ok(f.sent.some(s=>s.body===routineText(p[kind],'2026-12-11','10:00')));assert.ok(f.sent.every(s=>s.type==='routine'&&s.url==='/notifications/#routines'));
 const restarted=createPush({env:f.env,now:f.now,send:async(s,p)=>f.sent.push(JSON.parse(p))});await restarted.tick();assert.equal(f.sent.length,3);f.time('2026-12-18T18:00Z');await restarted.tick();assert.equal(f.sent.length,6);assert.notEqual(f.sent[0].body,f.sent[3].body);
});
test('day selection and five-minute window avoid late reminders; multiple slots remain independent',async t=>{
 const f=await fixture(t),p=plans();p.cooking.enabled=false;p.teeth.enabled=false;p.water.times=['10:00','14:00'];await save(f,p);f.time('2026-12-11T18:05Z');await f.push.tick();assert.equal(f.sent.length,0);f.time('2026-12-11T22:03Z');await f.push.tick();assert.equal(f.sent.length,1);f.time('2026-12-12T18:00Z');await f.push.tick();assert.equal(f.sent.length,1);
});
test('master switch, quiet hours and individual category switches apply without depending on bell switch',async t=>{
 const f=await fixture(t),p=plans();p.cooking.enabled=false;p.teeth.enabled=false;await save(f,p);await f.push.settings(f.s.endpoint,{...PUSH_DEFAULTS,enabled:false});await f.push.tick();assert.equal(f.sent.length,0);await f.push.settings(f.s.endpoint,{...PUSH_DEFAULTS,bell:false,quietStart:'09:00',quietEnd:'11:00'});f.time('2026-12-18T18:00Z');await f.push.tick();assert.equal(f.sent.length,0);await f.push.settings(f.s.endpoint,{...PUSH_DEFAULTS,bell:false});f.time('2026-12-25T18:00Z');await f.push.tick();assert.equal(f.sent.length,1);
});
test('two devices keep separate schedules and text, and duplicate saves do not reset subscriptions',async t=>{
 const f=await fixture(t),second=sub();await f.push.subscribe(second);const p=plans();p.cooking.enabled=false;p.teeth.enabled=false;await save(f,p);await f.push.tick();assert.equal(f.sent.length,1);assert.equal(f.sent[0].endpoint,f.s.endpoint);assert.equal((await f.push.routines(second.endpoint)).revision,0);await f.push.subscribe(f.s);assert.equal((await f.push.routines(f.s.endpoint)).revision,1);
});
test('DST repeated local hour sends once; spring skipped hour is not made up',async t=>{
 const f=await fixture(t),p=plans();p.cooking.enabled=false;p.teeth.enabled=false;p.water.days=[0];p.water.times=['01:30','02:30'];await save(f,p);await f.push.settings(f.s.endpoint,{...PUSH_DEFAULTS,quiet:false});f.time('2026-11-01T08:30Z');await f.push.tick();assert.equal(f.sent.length,1);f.time('2026-11-01T09:30Z');await f.push.tick();assert.equal(f.sent.length,1);f.time('2026-03-08T10:30Z');await f.push.tick();assert.equal(f.sent.length,1);
});
test('unknown network outcome is not retried and reservation disk failure prevents send',async t=>{
 const f=await fixture(t),p=plans();p.cooking.enabled=false;p.teeth.enabled=false;await save(f,p);let attempts=0;const failed=createPush({env:f.env,now:f.now,send:async()=>{attempts++;throw Error('timeout');}});await failed.tick();await failed.tick();assert.equal(attempts,1);await createPush({env:f.env,now:f.now,send:async()=>attempts++}).tick();assert.equal(attempts,1);
 const g=await fixture(t);await save(g,p);await rename(join(g.dir,'push/state.json'),join(g.dir,'push/state.old'));await mkdir(join(g.dir,'push/state.json'));await assert.rejects(g.push.tick());assert.equal(g.sent.length,0);
});
test('authenticated same-origin device API only; no new anonymous write or private key response',async t=>{
 const f=await fixture(t),store=await createStore({directory:f.dir}),config={origin:'https://fridge.example',password:'owner-password-at-least-twenty-characters',secret:'mcp-secret-at-least-thirty-two-characters'},server=createFridgeServer({store,config,push:f.push});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port,post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 for(const path of ['/api/push/routines','/api/push/routines/save'])assert.equal((await post(path,{})).status,401);const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0],data={endpoint:f.s.endpoint,requestId:randomUUID(),expectedRevision:0,schedules:plans()};assert.equal((await post('/api/push/routines/save',data,{cookie,origin:'https://evil.example'})).status,403);assert.equal((await post('/api/push/routines/save',data,{cookie,origin:config.origin})).status,200);
 const large=plans();for(const kind of Object.keys(large))large[kind].texts=Array(10).fill('喝'.repeat(100));const largeRequest={...data,requestId:randomUUID(),expectedRevision:1,schedules:large};assert.ok(Buffer.byteLength(JSON.stringify(largeRequest))>8192);assert.equal((await post('/api/push/routines/save',largeRequest,{cookie,origin:config.origin})).status,200);
 const result=await (await post('/api/push/routines',{endpoint:f.s.endpoint},{cookie,origin:config.origin})).text();assert.doesNotMatch(result,/privateKey|p256dh|subscription/);assert.equal(store.snapshot().revision,0);const worker=await (await fetch(base+'/sw.js')).text();assert.match(worker,/'\/notifications\/#routines'/);assert.doesNotMatch(worker,/caches\.open/);
});

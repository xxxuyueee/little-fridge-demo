import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createTasteLab,TASTE_SYSTEM_PROMPT } from '../taste-lab.mjs';
import { createFridgeServer } from '../http.mjs';
import { createStore } from '../store.mjs';

const credentials={secret:'taste-mcp-secret-at-least-32-characters',password:'taste-owner-password-at-least-20',origin:'https://fridge.example'};
const dish=()=>({requestId:randomUUID(),name:'番茄炒蛋',ingredients:'番茄、鸡蛋',seasoning:'盐、糖、油',method:'先炒蛋，再炒番茄，合炒'});
const answer=(text='热的番茄汁带着酸味，鸡蛋松软。',finish='stop')=>new Response(JSON.stringify({choices:[{message:{content:text},finish_reason:finish}],usage:{prompt_tokens:500,completion_tokens:200}}),{headers:{'Content-Type':'application/json'}});
async function fixture(t,extra={}){
 const dir=await mkdtemp(join(tmpdir(),'fridge-taste-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const env={TASTE_LAB_ENABLED:'true',FRIDGE_DATA_DIR:dir,TASTE_QWEN_API_KEY:'qwen-secret-for-tests',TASTE_DEEPSEEK_API_KEY:'deepseek-secret-for-tests',TASTE_GLM_API_KEY:'glm-secret-for-tests',...extra};
 return {dir,env};
}

test('disabled, missing credentials and invalid endpoints never call upstream or break MCP config',async t=>{
 for(const overrides of [{TASTE_LAB_ENABLED:'false'},{TASTE_DEEPSEEK_API_KEY:'',TASTE_GLM_API_KEY:''},{TASTE_QWEN_BASE_URL:'http://127.0.0.1/private'},{TASTE_QWEN_BASE_URL:'https://evil.example/compatible-mode/v1'},{TASTE_LAB_DAILY_CALLS:'1000'}]){
  const {env}=await fixture(t,overrides);let calls=0;const lab=createTasteLab({env,fetchImpl:async()=>{calls++;return answer();}});
  assert.equal((await lab.config()).ready,false);await assert.rejects(lab.compare(dish()),{status:503});assert.equal(calls,0);
 }
});

test('blind comparisons share prompt, disable thinking, bound output, and never reveal keys/models until selection',async t=>{
 const {env,dir}=await fixture(t);const calls=[];
 const lab=createTasteLab({env,fetchImpl:async(url,options)=>{calls.push({url,options});return answer();}});
 const input=dish(),round=await lab.compare(input);assert.equal(round.entries.length,3);assert.equal(calls.length,3);
 for(const entry of round.entries)for(const key of ['provider','model','label','durationMs','usage','estimatedCostUsd'])assert.equal(Object.hasOwn(entry,key),false);
 for(const {url,options} of calls){const body=JSON.parse(options.body);assert.equal(body.messages[0].content,TASTE_SYSTEM_PROMPT);assert.deepEqual(JSON.parse(body.messages[1].content),Object.fromEntries(Object.entries(input).filter(([k])=>k!=='requestId')));assert.equal(body.max_tokens,384);assert.equal(body.stream,false);assert.equal(options.redirect,'error');assert.match(url,/^https:/);if(body.model==='qwen-flash')assert.equal(body.enable_thinking,false);else assert.equal(body.thinking.type,'disabled');}
 const replay=await lab.compare(input);assert.deepEqual(replay,round);assert.equal(calls.length,3);
 const revealed=await lab.choose({id:round.id,choice:round.entries[0].id});assert.equal(revealed.revealed,true);assert.ok(revealed.entries.every(e=>e.model&&e.usage&&typeof e.durationMs==='number'));
 assert.equal(revealed.entries.find(e=>e.provider==='deepseek').estimatedCostUsd,.00039);
 assert.doesNotMatch(JSON.stringify(revealed),/secret-for-tests/);
 assert.doesNotMatch(await readFile(join(dir,'taste-lab.json'),'utf8'),/secret-for-tests/);
 await assert.rejects(lab.choose({id:round.id,choice:round.entries[1].id}),{status:409});
 const restarted=createTasteLab({env,fetchImpl:async()=>{throw Error('must not retry');}});assert.deepEqual(await restarted.get(round.id),revealed);assert.equal((await restarted.config()).usedCalls,3);
});

test('one active round, durable daily reservations, no retries, and a new UTC day resets usage',async t=>{
 const {env}=await fixture(t,{TASTE_LAB_DAILY_CALLS:'3'});let release;const gate=new Promise(r=>release=r);let calls=0;
 let time=Date.parse('2026-11-15T23:59:00Z');
 const lab=createTasteLab({env,now:()=>time,fetchImpl:async()=>{calls++;await gate;return answer();}});
 const pending=lab.compare(dish());
 while(calls<3)await new Promise(r=>setTimeout(r,2));
 await assert.rejects(lab.compare(dish()),{status:429});release();await pending;assert.equal(calls,3);
 await assert.rejects(lab.compare(dish()),{status:429});
 const restarted=createTasteLab({env,now:()=>time,fetchImpl:async()=>answer()});await assert.rejects(restarted.compare(dish()),{status:429});
 time=Date.parse('2026-11-16T00:01:00Z');await restarted.compare(dish());assert.equal((await restarted.config()).usedCalls,3);
});

test('upstream auth failures, malformed/oversized/truncated responses are sanitized and charged against the call budget',async t=>{
 const {env}=await fixture(t);let count=0;
 const lab=createTasteLab({env,fetchImpl:async()=>{
  count++;if(count===1)return new Response('api key qwen-secret-for-tests invalid',{status:401});
  if(count===2)return answer('不完整的内容','length');
  return new Response('x'.repeat(100001));
 }});
 const round=await lab.compare(dish());assert.ok(round.entries.every(e=>e.status==='error'));assert.equal((await lab.config()).usedCalls,3);
 assert.doesNotMatch(JSON.stringify(round),/secret|qwen|deepseek|glm/);
 const shown=await lab.choose({id:round.id,choice:'none'});assert.equal(shown.revealed,true);assert.equal(shown.entries.find(e=>e.provider==='deepseek').usage.outputTokens,200);
});

test('timeouts stop requests without automatic retry',async t=>{
 const {env}=await fixture(t);let calls=0;
 const lab=createTasteLab({env,timeoutMs:10,fetchImpl:async(url,{signal})=>{calls++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));}});
 const round=await lab.compare(dish());assert.equal(calls,3);assert.ok(round.entries.every(e=>e.status==='error'));assert.equal((await lab.config()).usedCalls,3);
});

test('invalid/oversized input and id reuse with changed dish make no model calls',async t=>{
 const {env}=await fixture(t);let calls=0;const lab=createTasteLab({env,fetchImpl:async()=>{calls++;return answer();}});
 for(const input of [null,{...dish(),name:''},{...dish(),ingredients:'a'.repeat(301)},{...dish(),endpoint:'https://evil.example'},{...dish(),requestId:'bad'}])await assert.rejects(lab.compare(input),{status:400});
 assert.equal(calls,0);const input=dish();await lab.compare(input);await assert.rejects(lab.compare({...input,name:'换了菜'}),{status:409});assert.equal(calls,3);
});

test('unreadable storage and failed reservations fail closed before spending; startup never overwrites corrupt files',async t=>{
 const {env,dir}=await fixture(t);let calls=0;const path=join(dir,'taste-lab.json');await writeFile(path,'broken');
 const lab=createTasteLab({env,fetchImpl:async()=>{calls++;return answer();}});await assert.rejects(lab.compare(dish()),{status:503});assert.equal(await readFile(path,'utf8'),'broken');assert.equal(calls,0);
 const second=await fixture(t);const fakeDir=join(second.dir,'not-a-directory');await writeFile(fakeDir,'keep');
 const bad=createTasteLab({env:{...second.env,FRIDGE_DATA_DIR:fakeDir},fetchImpl:async()=>{calls++;return answer();}});await assert.rejects(bad.compare(dish()));assert.equal(calls,0);
});

test('restart marks reserved in-progress rounds interrupted without repeating billable calls',async t=>{
 const {env,dir}=await fixture(t);const input=dish();
 await writeFile(join(dir,'taste-lab.json'),JSON.stringify({version:1,day:new Date().toISOString().slice(0,10),calls:3,rounds:[{id:input.requestId,dish:Object.fromEntries(Object.entries(input).filter(([k])=>k!=='requestId')),at:new Date().toISOString(),status:'running',choice:null,entries:[]}]}));
 const lab=createTasteLab({env,fetchImpl:async()=>{throw Error('no retry');}});assert.equal((await lab.compare(input)).status,'interrupted');assert.equal((await lab.config()).usedCalls,3);
});

test('HTTP lab uses owner session and same origin; MCP bearer alone cannot call it; fridge data and MCP stay unchanged',async t=>{
 const {env,dir}=await fixture(t),store=await createStore({directory:dir});const snapshot=store.snapshot();let calls=0;
 const lab=createTasteLab({env,fetchImpl:async()=>{calls++;return answer();}});
 const server=createFridgeServer({store,config:credentials,tasteLab:lab});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`,post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await fetch(base+'/taste-lab/',{redirect:'manual'})).status,303);
 assert.equal((await post('/api/taste-lab/compare',dish())).status,401);
 assert.equal((await post('/api/taste-lab/compare',dish(),{authorization:'Bearer '+credentials.secret,origin:credentials.origin})).status,401);
 const login=await post('/session',{password:credentials.password},{origin:credentials.origin}),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await fetch(base+'/taste-lab/',{headers:{cookie}})).status,200);
 assert.equal((await post('/api/taste-lab/compare',dish(),{cookie,origin:'https://evil.example'})).status,403);assert.equal(calls,0);
 const response=await post('/api/taste-lab/compare',dish(),{cookie,origin:credentials.origin});assert.equal(response.status,200);assert.equal((await response.json()).entries.length,3);assert.equal(calls,3);
 assert.equal((await fetch(base+'/api/taste-lab/compare',{headers:{cookie}})).status,404);
 const tools={jsonrpc:'2.0',id:1,method:'tools/list'};assert.equal((await post('/mcp',tools)).status,401);assert.ok((await (await post('/mcp',tools,{authorization:'Bearer '+credentials.secret})).json()).result.tools.length>0);
 assert.deepEqual(store.snapshot(),snapshot);assert.deepEqual(await (await fetch(base+'/health')).json(),{ok:true,mode:'persistent',storage:'disk'});
});

test('preview/demo mode cannot reach a billable lab even with injected configuration',async t=>{
 const store=await createStore({demo:true});let calls=0;const tasteLab={compare:async()=>{calls++;}};
 const server=createFridgeServer({store,demo:true,tasteLab});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const response=await fetch(`http://127.0.0.1:${server.address().port}/api/taste-lab/compare`,{method:'POST',body:JSON.stringify(dish())});assert.equal(response.status,403);assert.equal(calls,0);
});

test('standalone preview embeds the exact UI script without replacement-string corruption',async()=>{
 const { execFileSync,spawnSync }=await import('node:child_process');
 const { fileURLToPath }=await import('node:url');
 const root=fileURLToPath(new URL('../',import.meta.url));
 execFileSync(process.execPath,['build-taste-preview.mjs'],{cwd:root});
 const html=await readFile(join(root,'taste-preview.html'),'utf8'),source=await readFile(join(root,'public/taste-lab.js'),'utf8');
 const script=/<script type="module">([\s\S]*?)<\/script>/.exec(html)[1];
 assert.equal(script,'globalThis.TASTE_PREVIEW=true;\n'+source);
 assert.equal(spawnSync(process.execPath,['--input-type=module','--check'],{input:script,encoding:'utf8'}).status,0);
 assert.doesNotMatch(html,/(?:src|href)="https?:\/\//);assert.doesNotMatch(html,/API_KEY/);
});

test('safe error categories distinguish auth, billing, permissions, models and rate limits only after reveal',async t=>{
 const cases=[
  [401,{error:{code:'InvalidApiKey',message:'key qwen-secret-for-tests at private-url'}},'auth','invalidapikey'],
  [403,{error:{code:'Arrearage',message:'billing account private'}},'balance','arrearage'],
  [403,{error:{code:'AccessDenied'}},'permission','accessdenied'],
  [404,{error:{code:'ModelNotFound'}},'model','modelnotfound'],
  [429,{error:{code:'Throttling.AllocationQuota'}},'quota','throttling.allocationquota'],
  [429,{error:{code:'Throttling.RateQuota'}},'rate','throttling.ratequota'],
  [400,{error:{code:'InvalidParameter'}},'request','invalidparameter'],
  [503,{error:{code:'private-qwen-secret-for-tests',message:'Bearer deepseek-secret-for-tests'}},'upstream',undefined]
 ];
 for(const [status,data,kind,code] of cases){
  const {env,dir}=await fixture(t);
  const lab=createTasteLab({env,fetchImpl:async()=>new Response(JSON.stringify(data),{status})});
  const round=await lab.compare(dish());assert.ok(round.entries.every(e=>e.status==='error'&&!Object.hasOwn(e,'diagnostic')));
  const revealed=await lab.choose({id:round.id,choice:'none'});
  for(const entry of revealed.entries){assert.equal(entry.diagnostic.kind,kind);assert.equal(entry.diagnostic.httpStatus,status);assert.equal(entry.diagnostic.code,code);assert.ok(entry.diagnostic.message);}
  assert.doesNotMatch(JSON.stringify(revealed),/secret-for-tests|private-url|billing account/);
  assert.doesNotMatch(await readFile(join(dir,'taste-lab.json'),'utf8'),/secret-for-tests|private-url|billing account/);
  const restarted=createTasteLab({env});assert.deepEqual(await restarted.get(round.id),revealed);
 }
});

test('non-JSON upstream errors still keep safe HTTP status, never raw text or headers',async t=>{
 const {env}=await fixture(t);
 const lab=createTasteLab({env,fetchImpl:async()=>new Response('Invalid key: qwen-secret-for-tests',{status:401,headers:{'x-request-id':'qwen-secret-for-tests'}})});
 const round=await lab.compare(dish()),result=await lab.choose({id:round.id,choice:'none'});
 assert.ok(result.entries.every(e=>e.diagnostic.kind==='auth'&&e.diagnostic.httpStatus===401));
 assert.doesNotMatch(JSON.stringify(result),/secret-for-tests|x-request-id/);
});

test('timeout, transport, malformed JSON and incomplete output have distinct safe diagnostics',async t=>{
 for(const kind of ['timeout','network','response','truncated','filtered']){
  const {env}=await fixture(t);let calls=0;
  const lab=createTasteLab({env,timeoutMs:10,fetchImpl:async(url,{signal})=>{
   calls++;
   if(kind==='timeout')return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('qwen-secret-for-tests')),{once:true}));
   if(kind==='network')throw Error('key qwen-secret-for-tests');
   if(kind==='response')return new Response('{bad qwen-secret-for-tests');
   return answer('some incomplete text',kind==='truncated'?'length':'content_filter');
  }});
  const round=await lab.compare(dish());const revealed=await lab.choose({id:round.id,choice:'none'});
  assert.equal(calls,3);assert.ok(revealed.entries.every(e=>e.diagnostic.kind===kind));assert.doesNotMatch(JSON.stringify(revealed),/secret-for-tests/);
 }
});

test('old failures remain readable and are identified as lacking historical diagnostics',async t=>{
 const {env,dir}=await fixture(t);const lab=createTasteLab({env,fetchImpl:async()=>new Response('',{status:500})});
 const round=await lab.compare(dish());let saved=JSON.parse(await readFile(join(dir,'taste-lab.json'),'utf8'));
 for(const entry of saved.rounds[0].entries)delete entry.failure;
 await writeFile(join(dir,'taste-lab.json'),JSON.stringify(saved));
 const restarted=createTasteLab({env});const shown=await restarted.choose({id:round.id,choice:'none'});
 assert.ok(shown.entries.every(e=>e.diagnostic.kind==='legacy'));assert.match(shown.entries[0].diagnostic.message,/无法反查/);
});

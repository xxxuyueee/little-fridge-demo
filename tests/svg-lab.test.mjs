import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createSvgLab,SVG_BUDGET_UNITS} from '../svg-lab.mjs';
import {safeSvg} from '../svg-safe.mjs';
import {createFridgeServer} from '../http.mjs';
import {createStore} from '../store.mjs';
const rawSvg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="5" y="5" width="90" height="90" fill="#abc"/><path d="M10 10L20 20" stroke="brown"/></svg>';
const ref='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
const request=()=>({requestId:randomUUID(),name:'牛奶盒',prompt:'暖色，绿边，简单小牛，贴纸白边。',model:'styles',match:'precise',reference:ref});
const answer=(options={})=>new Response(JSON.stringify({credits:105,style_id:'f778584b-34ff-063c-63b0-4af4209692cf',data:[0,1].map(()=>({b64_json:Buffer.from(rawSvg).toString('base64')})),...options}));
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'svg-lab-'));t.after(()=>rm(dir,{recursive:true,force:true}));return {dir,env:{SVG_LAB_ENABLED:'true',RECRAFT_API_TOKEN:'recraft-private-test-key',FRIDGE_DATA_DIR:dir}};}
test('SVG parser accepts static paths and local gradients, removes comments and rejects active/external content',()=>{
 assert.match(safeSvg(rawSvg),/<rect/);
 assert.match(safeSvg('<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M0 0" fill="url(#a)"/></svg>'),/url\(#a\)/);
 assert.doesNotMatch(safeSvg('<svg><!-- marker --><rect style="fill:#fff;stroke:brown" width="1" height="1"/></svg>'),/marker|style=/);
 for(const bad of ['<svg><script>alert(1)</script></svg>','<svg onload="alert(1)"></svg>','<!DOCTYPE svg [<!ENTITY a SYSTEM "file:///etc/passwd">]><svg>&a;</svg>','<svg><foreignObject/></svg>','<svg><image href="https://evil.example/a"/></svg>','<svg><path fill="url(https://evil.example/a)"/></svg>','<svg><style>path{fill:url(https://evil.example)}</style></svg>','<svg><path style="fill: url(&#35;x);background:url(https://evil.example)"/></svg>','<svg><path style="filter:blur(1px)"/></svg>','<svg><?xml-stylesheet href="https://evil.example/x"?></svg>','<svg><use href="#x"/></svg>','<svg xmlns="https://evil.example"/>'])assert.throws(()=>safeSvg(bad));
 assert.throws(()=>safeSvg('x'.repeat(2*1024*1024+1)));
 assert.throws(()=>safeSvg('<svg>'+'<g>'.repeat(50)+'</g>'.repeat(50)+'</svg>'));
});
test('successful pair persists SVGs, style cache and choice; replay and restart never regenerate',async t=>{
 const f=await fixture(t);let calls=0;const payloads=[],lab=createSvgLab({...f,fetchImpl:async(url,options)=>{calls++;assert.equal(url,'https://external.api.recraft.ai/v1/images/generations');assert.equal(options.redirect,'error');const body=JSON.parse(options.body);payloads.push(body);assert.equal(body.n,2);assert.equal(body.response_format,'b64_json');assert.equal(body.model,'recraftv4_styles_vector');return answer({credits:body.style_id?100:105});}}),raw=request();
 const r=await lab.generate(raw);assert.equal(r.status,'ready');assert.equal(r.accountedUnits,105);assert.equal(calls,1);assert.deepEqual(await lab.generate(raw),r);assert.equal(calls,1);assert.equal((await lab.config()).usedUnits,105);
 const chosen=await lab.choose({id:r.id,slot:1});assert.equal(chosen.choice,1);const image=await lab.image(r.id,1);assert.equal(image.toString(),safeSvg(rawSvg));
 await lab.generate(request());assert.equal(payloads[1].style_id,'f778584b-34ff-063c-63b0-4af4209692cf');assert.equal(payloads[1].style_reference_urls,undefined);assert.equal((await lab.config()).usedUnits,205);
 const saved=await readFile(join(f.dir,'svg-lab','state.json'),'utf8');assert.doesNotMatch(saved,/recraft-private-test-key|data:image\/png/);
 const reload=createSvgLab({...f,fetchImpl:async()=>{throw Error('Must not call');}});assert.deepEqual(await reload.get(r.id),chosen);assert.deepEqual(await reload.image(r.id,1),image);
 await assert.rejects(lab.generate({...raw,prompt:'Different'}),{status:409});
});
test('invalid inputs and disabled mode never spend or send external requests',async t=>{
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer();}});
 for(const raw of [{...request(),model:'unknown'},{...request(),reference:null},{...request(),reference:'https://127.0.0.1/private'},{...request(),reference:'data:image/svg+xml;base64,PHN2Zy8+'},{...request(),reference:'data:image/png;base64,YmFk'},{...request(),reference:'x'.repeat(2800001)},{...request(),prompt:'x'.repeat(1601)},{...request(),secret:'bad'}])await assert.rejects(lab.generate(raw));
 assert.equal(calls,0);const off=createSvgLab({...f,env:{...f.env,SVG_LAB_ENABLED:'false'}});assert.equal((await off.config()).ready,false);await assert.rejects(off.generate(request()),{status:503});assert.equal(calls,0);
});
test('one active call, duplicate in-flight request returns preparing without spending twice',async t=>{
 const f=await fixture(t);let release,calls=0;const gate=new Promise(r=>release=r),lab=createSvgLab({...f,fetchImpl:async()=>{calls++;await gate;return answer();}}),raw=request(),job=lab.generate(raw);while(!calls)await new Promise(r=>setTimeout(r,2));
 const pending=await lab.generate(raw);assert.equal(pending.status,'preparing');assert.equal((await lab.config()).usedUnits,105);await assert.rejects(lab.generate(request()),{status:429});release();await job;assert.equal(calls,1);
});
test('budget is lifetime 5000 units, survives restart and never resets at midnight',async t=>{
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer({style_id:undefined});}});
 for(let i=0;i<47;i++)await lab.generate(request());assert.equal((await lab.config()).usedUnits,4935);await assert.rejects(lab.generate(request()),{status:429});assert.equal(calls,47);assert.equal(SVG_BUDGET_UNITS,5000);
 const restarted=createSvgLab({...f,now:()=>Date.parse('2027-01-01'),fetchImpl:async()=>{calls++;return answer();}});await assert.rejects(restarted.generate(request()),{status:429});assert.equal(calls,47);
});
test('cost mismatch stops subsequent calls, missing cost retains full reserved allowance',async t=>{
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer({credits:200});}});const r=await lab.generate(request());assert.equal(r.accountedUnits,200);assert.equal((await lab.config()).priceMismatch,true);await assert.rejects(lab.generate(request()),{status:409});assert.equal(calls,1);
 const f2=await fixture(t),unknown=createSvgLab({...f2,fetchImpl:async()=>answer({credits:undefined})}),u=await unknown.generate(request());assert.equal(u.reportedUnits,null);assert.equal(u.accountedUnits,105);
});
test('safe failures, malformed/oversized/unsafe responses and timeout never auto retry or leak provider errors',async t=>{
 for(const kind of ['auth','balance','network','malformed','oversized','unsafe','timeout']){
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,timeoutMs:5,fetchImpl:async(url,{signal})=>{calls++;
 if(kind==='auth'||kind==='balance')return new Response('recraft-private-test-key',{status:kind==='auth'?401:402});if(kind==='network')throw Error('recraft-private-test-key');if(kind==='malformed')return new Response('recraft-private-test-key');if(kind==='oversized')return new Response('x'.repeat(6500001));if(kind==='unsafe')return answer({data:[{b64_json:Buffer.from('<svg><script>recraft-private-test-key</script></svg>').toString('base64')}]});return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('recraft-private-test-key')),{once:true}));}}),raw=request(),r=await lab.generate(raw);
 assert.equal(r.status,'failed');assert.equal(r.accountedUnits,105);assert.doesNotMatch(JSON.stringify(r),/recraft-private-test-key/);await lab.generate(raw);assert.equal(calls,1);
 }
});
test('restart interrupts pending work, corrupt metadata and altered SVG files fail closed',async t=>{
 const f=await fixture(t),lab=createSvgLab({...f,fetchImpl:async()=>answer()}),raw=request(),r=await lab.generate(raw),file=join(f.dir,'svg-lab','state.json');let saved=JSON.parse(await readFile(file));saved.rounds[0].status='preparing';await writeFile(file,JSON.stringify(saved));let calls=0;
 const restart=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer();}});assert.equal((await restart.generate(raw)).status,'interrupted');assert.equal(calls,0);
 await writeFile(join(f.dir,'svg-lab',r.id+'-0.svg'),'<svg/>');await assert.rejects(restart.image(r.id,0),{status:503});
 await writeFile(file,'bad');await assert.rejects(createSvgLab({...f}).config(),{status:503});assert.equal(await readFile(file,'utf8'),'bad');
});
test('partial results remain available and invalid reference cache entries cannot bypass validation',async t=>{
 const f=await fixture(t),lab=createSvgLab({...f,fetchImpl:async()=>answer({credits:55,data:[{b64_json:Buffer.from(rawSvg).toString('base64')}]})});const r=await lab.generate(request());assert.equal(r.status,'partial');assert.equal(r.images.length,1);assert.equal(r.accountedUnits,55);await lab.choose({id:r.id,slot:0});await assert.rejects(lab.choose({id:r.id,slot:1}),{status:409});
 const file=join(f.dir,'svg-lab','state.json'),s=JSON.parse(await readFile(file));s.styles[0].id='../../secret';await writeFile(file,JSON.stringify(s));await assert.rejects(createSvgLab({...f}).config(),{status:503});
});
test('durable reservation failure does not call the paid API',async t=>{
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer();}});await lab.generate(request());const file=join(f.dir,'svg-lab','state.json');await rename(file,file+'.old');await mkdir(file);await assert.rejects(lab.generate(request()));assert.equal(calls,1);
});
test('owner-only page, API and image downloads; old MCP and inventory unaffected',async t=>{
 const f=await fixture(t),store=await createStore({directory:f.dir}),svgLab=createSvgLab({...f,fetchImpl:async()=>answer()}),config={origin:'https://fridge.example',password:'test-web-password-with-at-least-20-characters',secret:'test-mcp-secret-with-at-least-32-characters'};
 const server=createFridgeServer({store,config,svgLab});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await fetch(base+'/svg-lab/',{redirect:'manual'})).status,303);
 for(const path of ['/api/svg-lab/config','/api/svg-lab/round?id='+randomUUID(),'/api/svg-lab/image?id='+randomUUID()+'&slot=0','/api/svg-lab/backup'])assert.equal((await fetch(base+path)).status,401);
 const login=await post('/session',{password:config.password},{origin:config.origin}),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await post('/api/svg-lab/generate',request(),{cookie,origin:'https://evil.example'})).status,403);assert.equal((await post('/api/svg-lab/generate',request(),{origin:config.origin})).status,401);
 assert.equal((await post('/api/svg-lab/recover',{id:randomUUID()},{origin:config.origin})).status,401);
 assert.equal((await post('/api/svg-lab/recover',{id:randomUUID()},{cookie,origin:'https://evil.example'})).status,403);
 const r=await (await post('/api/svg-lab/generate',request(),{cookie,origin:config.origin})).json();assert.equal(r.status,'ready');const image=await fetch(base+'/api/svg-lab/image?id='+r.id+'&slot=0&download=1',{headers:{cookie}});assert.equal(image.status,200);assert.match(image.headers.get('content-disposition'),/attachment/);assert.match(image.headers.get('content-security-policy'),/sandbox/);assert.doesNotMatch(await image.text(),/script|recraft-private/);
 assert.equal((await post('/api/svg-lab/choose',{id:r.id,slot:0},{cookie,origin:'https://evil.example'})).status,403);
 assert.equal((await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'})).status,401);const old=await (await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'fridge_inspect',arguments:{}}},{Authorization:'Bearer '+config.secret})).json();assert.equal(old.result.isError,false);assert.equal(store.snapshot().revision,0);assert.equal((await fetch(base+'/health')).status,200);
});
test('standalone page embeds exact client scripts and never needs a key or external assets',async()=>{
 const {spawnSync}=await import('node:child_process');const built=spawnSync(process.execPath,['build-svg-lab-preview.mjs'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});assert.equal(built.status,0,built.stderr);
 const html=await readFile(new URL('../svg-lab-preview.html',import.meta.url),'utf8'),js=await readFile(new URL('../public/svg-lab.js',import.meta.url),'utf8');assert.ok(html.includes(js.replace("import {samples} from './svg-lab-samples.js';",'')));assert.match(html,/window.SVG_LAB_PREVIEW=true/);assert.doesNotMatch(html,/<(?:script|link)[^>]+(?:src|href)="\//);assert.doesNotMatch(html,/recraft-private-test-key|RECRAFT_API_TOKEN/);
});

test('normal SVG export metadata and class styles are accepted; dangerous CSS remains blocked',()=>{
 const source='<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xml:space="preserve"><metadata><anything>ignored</anything></metadata><style type="text/css"><![CDATA[.st0{fill:#abc;stroke-width:2}]]></style><path class="st0" d="M0 0L10 10"/></svg>';
 const clean=safeSvg(source);assert.match(clean,/class="st0"/);assert.match(clean,/\.st0\{fill:#abc;stroke-width:2\}/);assert.doesNotMatch(clean,/metadata|anything|xml:space/);
 assert.match(safeSvg('<svg><path fill="url( &quot;#a&quot; )"/></svg>'),/url\(#a\)/);
 for(const css of ['@import "https://evil.example";','.a{fill:url(https://evil.example)}','.a{background:red}','.a{fill:red}garbage','.a{fill:var(--evil)}'])assert.throws(()=>safeSvg('<svg><style>'+css+'</style></svg>'));
});
test('both originals survive a validation failure; free recheck never invokes model or changes ledger',async t=>{
 const f=await fixture(t);let calls=0;const unsafe='<svg><script>alert(1)</script></svg>',lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer({data:[unsafe,rawSvg].map(s=>({b64_json:Buffer.from(s).toString('base64')}))});}});
 const r=await lab.generate(request());assert.equal(r.status,'failed');assert.equal(r.sources.length,2);assert.match(r.error,/检查 SVG.*ELEMENT \/ script/);
 assert.equal(await readFile(join(f.dir,'svg-lab',r.id+'-0.source.svg'),'utf8'),unsafe);assert.equal(await readFile(join(f.dir,'svg-lab',r.id+'-1.source.svg'),'utf8'),rawSvg);
 const restarted=createSvgLab({...f,fetchImpl:async()=>{calls++;throw Error('No paid retry');}}),checked=await restarted.recover({id:r.id});assert.equal(checked.status,'partial');assert.equal(checked.images[0].slot,1);assert.equal(checked.accountedUnits,105);assert.equal((await restarted.config()).usedUnits,105);assert.equal(calls,1);assert.match((await restarted.image(r.id,1)).toString(),/<rect/);
 await assert.rejects(restarted.recover({id:r.id,files:[Buffer.from(rawSvg).toString('base64')]}),{status:409});
 await writeFile(join(f.dir,'svg-lab',r.id+'-1.source.svg'),'<svg/>');const tampered=await restarted.recover({id:r.id});assert.match(tampered.error,/读取原文件/);assert.equal(calls,1);
});
test('legacy failed round can import originals without spending; invalid imports and unsafe SVG are blocked',async t=>{
 const f=await fixture(t);let calls=0;const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer({data:[]});}}),r=await lab.generate(request()),file=join(f.dir,'svg-lab','state.json');
 const saved=JSON.parse(await readFile(file));delete saved.rounds[0].sources;await writeFile(file,JSON.stringify(saved));
 const legacy=createSvgLab({...f,fetchImpl:async()=>{calls++;throw Error('No paid retry');}});await assert.rejects(legacy.recover({id:r.id}),{status:409});
 for(const input of [{id:'../bad'}, {id:r.id,files:['not base64']},{id:r.id,files:[]},{id:r.id,files:['a','a','a']},{id:r.id,secret:'bad'}])await assert.rejects(legacy.recover(input),{status:400});
 const imported=await legacy.recover({id:r.id,files:[Buffer.from(rawSvg).toString('base64')]});assert.equal(imported.status,'partial');assert.equal(imported.sources[0].origin,'upload');assert.equal(imported.accountedUnits,105);assert.equal((await legacy.config()).usedUnits,105);assert.equal(calls,1);
 const reload=createSvgLab({...f});assert.equal((await reload.get(r.id)).sources[0].origin,'upload');
});

test('standard SVG display values work in attributes, inline styles and class rules',()=>{
 for(const display of ['block','inline','none','inline-block','inherit','initial','unset','revert','revert-layer','table','inline-table','flex','grid']){
  for(const source of ['<svg display="'+display+'"><path d="M0 0"/></svg>','<svg><g style="display:'+display+'"><path d="M0 0"/></g></svg>','<svg><style>.art{display:'+display+'}</style><path class="art" d="M0 0"/></svg>'])assert.ok(safeSvg(source).includes(display));
 }
 assert.match(safeSvg('<svg visibility="inherit"/>'),/visibility="inherit"/);
 for(const display of ['url(https://evil.example)','expression(alert(1))','unknown','block!important','block;fill:red'])assert.throws(()=>safeSvg('<svg display="'+display+'"/>'));
 assert.throws(()=>safeSvg('<svg><style>.a{display:block;background:url(https://evil.example)}</style></svg>'));
});
test('previously rejected display export recovers from saved sources without another paid call',async t=>{
 const f=await fixture(t);let calls=0;const exported='<svg xmlns="http://www.w3.org/2000/svg" display="block"><style>.st0{display:inherit;fill:#abc}</style><path class="st0" d="M0 0L10 10"/></svg>';
 const lab=createSvgLab({...f,fetchImpl:async()=>{calls++;return answer({data:[0,1].map(()=>({b64_json:Buffer.from(exported).toString('base64')}))});}}),r=await lab.generate(request());assert.equal(r.status,'ready');
 // Model the previous checker's failure while retaining its already saved originals and bill.
 const file=join(f.dir,'svg-lab','state.json'),state=JSON.parse(await readFile(file));state.rounds[0].images=[];state.rounds[0].status='failed';state.rounds[0].error='检查 SVG未通过（VALUE / display）。';await writeFile(file,JSON.stringify(state));
 const restarted=createSvgLab({...f,fetchImpl:async()=>{calls++;throw Error('Must never generate during recovery');}}),recovered=await restarted.recover({id:r.id});assert.equal(recovered.status,'ready');assert.equal(recovered.images.length,2);assert.equal(recovered.error,undefined);assert.equal(recovered.accountedUnits,105);assert.equal((await restarted.config()).usedUnits,105);assert.equal(calls,1);assert.match((await restarted.image(r.id,0)).toString(),/display="block"/);
});

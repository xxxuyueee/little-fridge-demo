import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {timeNow} from '../time-tool.mjs';
import {createStore} from '../store.mjs';
import {createFridgeServer} from '../http.mjs';
test('time_now returns exactly one short Irvine line in winter and summer, including date rollover',()=>{
 assert.equal(timeNow({},Date.parse('2026-12-11T22:32Z')),'2026-12-11 Fri 14:32 -08:00');assert.equal(timeNow({},Date.parse('2026-07-11T22:32Z')),'2026-07-11 Sat 15:32 -07:00');assert.equal(timeNow({},Date.parse('2026-12-12T07:59Z')),'2026-12-11 Fri 23:59 -08:00');assert.equal(timeNow({},Date.parse('2026-12-12T08:00Z')),'2026-12-12 Sat 00:00 -08:00');
});
test('time_now tracks DST transitions and rejects unused arguments',()=>{
 assert.equal(timeNow({},Date.parse('2026-03-08T09:59Z')),'2026-03-08 Sun 01:59 -08:00');assert.equal(timeNow({},Date.parse('2026-03-08T10:00Z')),'2026-03-08 Sun 03:00 -07:00');assert.equal(timeNow({},Date.parse('2026-11-01T08:30Z')),'2026-11-01 Sun 01:30 -07:00');assert.equal(timeNow({},Date.parse('2026-11-01T09:30Z')),'2026-11-01 Sun 01:30 -08:00');for(const args of [null,[],{timezone:'UTC'},'now'])assert.throws(()=>timeNow(args),{status:400});
});
test('authenticated MCP exposes time_now as plain text without data storage, and keeps old tools',async t=>{
 const store=await createStore({demo:true}),config={origin:'https://fridge.example',password:'owner-password-at-least-twenty-characters',secret:'mcp-secret-at-least-thirty-two-characters'},server=createFridgeServer({store,config});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});const base='http://127.0.0.1:'+server.address().port;
 const rpc=(method,params,auth=true)=>fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{authorization:'Bearer '+config.secret}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
 assert.equal((await rpc('tools/call',{name:'time_now',arguments:{}},false)).status,401);const r=await (await rpc('tools/call',{name:'time_now',arguments:{}})).json();assert.equal(r.result.isError,false);assert.match(r.result.content[0].text,/^\d{4}-\d{2}-\d{2} (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{2}:\d{2} -0[78]:00$/);assert.equal(r.result.content[0].text.length,27);
 const list=(await (await rpc('tools/list')).json()).result.tools;for(const name of ['time_now','fridge_inspect','table_inspect','corner_nest_guidance'])assert.ok(list.some(t=>t.name===name));assert.equal((await (await rpc('tools/call',{name:'time_now',arguments:{unused:true}})).json()).result.isError,true);assert.equal(store.snapshot().revision,0);
});

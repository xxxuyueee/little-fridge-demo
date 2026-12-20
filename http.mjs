import {createPlaid,FINANCE_TOOLS} from './plaid.mjs';
import {createIOSBridge,HEALTH_TOOLS} from './ios-bridge.mjs';
import {TIME_TOOLS,timeNow} from './time-tool.mjs';
import {createTodoList,TODO_TOOLS,TODO_INSTRUCTIONS} from './todo.mjs';
import {createPush,PUSH_TOOLS,PUSH_INSTRUCTIONS} from './push.mjs';
import {createCorner,CORNER_TOOLS,CORNER_INSTRUCTIONS} from './corner.mjs';
import {createWeather} from './weather.mjs';
import { createMenuPlanner, MENU_TOOLS, MENU_INSTRUCTIONS } from './menu.mjs';
import { createSvgLab } from './svg-lab.mjs';
import { createDiningTable, TABLE_TOOLS, TABLE_INSTRUCTIONS } from './dining.mjs';
import { createTasteLab } from './taste-lab.mjs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { TOOLS, ZONES, FRIDGE_INSTRUCTIONS } from './store.mjs';
import { createBackup, parseBackup, BACKUP_MAX_BYTES } from './backup.mjs';
const cornerAssets={'/corner.css':['corner.css','text/css'],'/corner.js':['corner.js','text/javascript'],'/nest-animals.js':['nest-animals.js','text/javascript'],'/nest-ui.js':['nest-ui.js','text/javascript'],'/nest.css':['nest.css','text/css']};
const menuAssets={'/menu-ui.js':['menu-ui.js','text/javascript']};
const svgAssets={'/svg-lab.js':['svg-lab.js','text/javascript'],'/svg-lab.css':['svg-lab.css','text/css'],'/svg-lab-samples.js':['svg-lab-samples.js','text/javascript']};
const tableAssets={'/table.css':['table.css','text/css'],'/table.js':['table.js','text/javascript']};
const tasteAssets={'/taste-lab.css':['taste-lab.css','text/css'],'/taste-lab.js':['taste-lab.js','text/javascript']};
const hash = value => createHash('sha256').update(value).digest();
const equal=(a,b)=>timingSafeEqual(hash(a),hash(b));
const assets = {'/finance.js':['finance.js','text/javascript'],'/finance-oauth.js':['finance-oauth.js','text/javascript'],'/finance.css':['finance.css','text/css'],'/ios.css':['ios.css','text/css'],'/ios.js':['ios.js','text/javascript'],'/todo.css':['todo.css','text/css'],'/todo.js':['todo.js','text/javascript'],'/navigation.css':['navigation.css','text/css'],'/notifications.css':['notifications.css','text/css'],'/routines-ui.js':['routines-ui.js','text/javascript'],'/notifications.js':['notifications.js','text/javascript'],'/sw.js':['sw.js','text/javascript'],'/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],'/haptics.css':['haptics.css','text/css'],'/haptics.js':['haptics.js','text/javascript'],'/note-policy.js':['note-policy.js','text/javascript'], '/fonts/yue-hand-v1.woff2':['fonts/yue-hand-v1.woff2','font/woff2'], '/fonts/jian-hand-v1.woff2':['fonts/jian-hand-v1.woff2','font/woff2'], '/backup-ui.js':['backup-ui.js','text/javascript'], '/logo.png':['logo.png','image/png'], '/app.js':['app.js','text/javascript'], '/style.css':['style.css','text/css'], '/icons.js':['icons.js','text/javascript'], '/login.js':['login.js','text/javascript']};
export function configuration(env=process.env) {
  const config={secret:env.FRIDGE_MCP_SECRET||'',password:env.FRIDGE_WEB_PASSWORD||'',origin:env.FRIDGE_PUBLIC_ORIGIN||env.RENDER_EXTERNAL_URL||'',mode:env.FRIDGE_MODE||'persistent'};
  if(!['persistent','demo'].includes(config.mode))throw new Error('FRIDGE_MODE 只能是 persistent 或 demo');
  if(config.secret.length<32||config.password.length<20||config.secret===config.password) throw new Error('请配置独立的 FRIDGE_MCP_SECRET（至少32字符）和 FRIDGE_WEB_PASSWORD（至少20字符）');
  const url=new URL(config.origin);
  if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash || !['','/'].includes(url.pathname))throw new Error('FRIDGE_PUBLIC_ORIGIN 必须是 HTTPS 公网地址');
  config.origin=url.origin;return config;
}
export function createFridgeServer({store,config,demo=false,demoData=false,tasteLab=createTasteLab(),diningTable=createDiningTable(),svgLab=createSvgLab(),menuPlanner=createMenuPlanner({store}),corner=createCorner(),weather=createWeather(),push=createPush({store}),todo=createTodoList(),ios=createIOSBridge({todo}),finance=createPlaid({origin:config?.origin})}) {
  if(!demo && !config)throw new Error('Missing access configuration');
  const cookieKey=demo?randomBytes(32).toString('hex'):createHash('sha256').update(`fridge-session:${config.password}`).digest('hex');
  const sign=body=>createHmac('sha256',cookieKey).update(body).digest('base64url');
  function session(req) {
    if(demo)return true;
    const cookie=/(?:^|;\s*)__Host-fridge=([^;]+)/.exec(req.headers.cookie||'')?.[1];
    if(!cookie)return false;
    const parts=cookie.split('.');if(parts.length!==2||!equal(parts[1],sign(parts[0])))return false;
    try {const payload=JSON.parse(Buffer.from(parts[0],'base64url'));return Number.isFinite(payload.exp)&&payload.exp>Date.now();}catch{return false;}
  }
  const attempts=new Map();
  async function body(req,limit=65536) {
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(new Error('太多了，减一点再试。'),{status:413});chunks.push(chunk);}
    try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw Object.assign(new Error('格式不对，按工具要求的字段重试。'),{status:400});}
  }
  return http.createServer(async(req,res)=>{
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
    const staticFile=async(file,type)=>{let data;try{data=await readFile(new URL(`public/${file}`,import.meta.url));}catch(error){if(error.code==='ENOENT')throw Object.assign(new Error('这里什么都没有。'),{status:404});throw error;}res.writeHead(200,{'Content-Type':type.startsWith('text/')?`${type}; charset=utf-8`:type,'Cache-Control':type==='font/woff2'?'public, max-age=31536000, immutable':'no-store'});res.end(req.method==='HEAD'?undefined:data);};
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const sameOrigin=()=>demo||(req.headers.origin===config.origin&&req.headers['sec-fetch-site']!=='cross-site');
    try {
      const path=new URL(req.url,'http://local').pathname;
      if(path==='/health'&&req.method==='GET')return json(200,{ok:true,mode:demo?'preview':demoData?'demo':'persistent',storage:store.persistent?'disk':'memory'});
      if(path==='/mcp') {
        if(demo)return json(403,{error:'本地预览不支持 MCP，连到服务器地址才能用。'});
        res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, Accept, MCP-Protocol-Version');
        if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
        if(!equal(req.headers.authorization||'',`Bearer ${config.secret}`))return json(401,{error:'Unauthorized'});
        if(req.method!=='POST')return json(405,{error:'Use POST'});
        const message=await body(req);
        if(!message||Array.isArray(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string'||(message.id!==undefined&&typeof message.id!=='number'&&typeof message.id!=='string'))return json(400,{error:'Invalid JSON-RPC request'});
        if(message.id===undefined){res.writeHead(202);return res.end();}
        const reply=result=>json(200,{jsonrpc:'2.0',id:message.id,result});
        if(message.method==='initialize')return reply({protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'our-little-fridge',version:'0.1.0'},instructions:(demoData?'这是共享体验版，状态仅保存在服务器内存，服务重启会恢复示例，请勿记录重要物品或私人信息。':'')+FRIDGE_INSTRUCTIONS+' '+TABLE_INSTRUCTIONS+' '+MENU_INSTRUCTIONS+' '+CORNER_INSTRUCTIONS+' '+PUSH_INSTRUCTIONS+' '+TODO_INSTRUCTIONS});
        if(message.method==='ping')return reply({});
        if(message.method==='tools/list')return reply({tools:[...TOOLS,...TABLE_TOOLS,...MENU_TOOLS,...CORNER_TOOLS,...PUSH_TOOLS,...TODO_TOOLS,...TIME_TOOLS,...HEALTH_TOOLS,...FINANCE_TOOLS]});
        if(message.method==='tools/call') {
          try {const name=message.params?.name;let result;if(FINANCE_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验版不读取银行资料。');result=await finance.inspect(name,message.params?.arguments);}else if(HEALTH_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验版不读取健康摘要。');result=await ios.inspect(message.params?.arguments);}else if(TIME_TOOLS.some(t=>t.name===name)){result=timeNow(message.params?.arguments);}else if(TODO_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验版不保存正式清单。');result=await todo.perform(name,message.params?.arguments,'agent');}else if(PUSH_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验版不发送正式通知。');result=await push.perform(name,message.params?.arguments,'agent');}else if(CORNER_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验版不保存私人日记。');result=await corner.perform(name,message.params?.arguments,'agent');}else if(MENU_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验冰箱不启用正式菜单生成。');result=await menuPlanner.perform(name,message.params?.arguments,'agent');}else if(TABLE_TOOLS.some(t=>t.name===name)){if(demoData||!store.persistent)throw new Error('体验冰箱暂不启用正式餐桌。');result=await diningTable.perform(name,message.params?.arguments,'agent');}else result=await store.perform(name,message.params?.arguments,'agent');if(!demoData&&store.persistent)void push.after(name,result);return reply({content:[{type:'text',text:typeof result==='string'?result:JSON.stringify(result)}],isError:false});}
          catch(error){return reply({content:[{type:'text',text:error.message}],isError:true});}
        }
        return json(200,{jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Method not found'}});
      }
      if(path==='/finance/oauth'&&req.method==='GET')return await staticFile('finance-oauth.html','text/html');
      if(path==='/finance/'&&['GET','HEAD'].includes(req.method)){
        if(!session(req)){res.writeHead(303,{Location:'/login'});return res.end();}
        const nonce=randomBytes(16).toString('base64');
        res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'nonce-${nonce}' https://cdn.plaid.com/link/v2/stable/link-initialize.js; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://production.plaid.com https://sandbox.plaid.com; frame-src https://cdn.plaid.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
        const html=(await readFile(new URL('public/finance.html',import.meta.url),'utf8')).replaceAll('PLAID_PAGE_NONCE',nonce);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(req.method==='HEAD'?undefined:html);
      }
      if(path.startsWith('/ios-connect/')){
        if(demo||demoData||!store.persistent)return json(403,{error:'体验版不启用 iPhone 连接。'});
        if(req.method!=='POST')return json(405,{error:'Use POST'});
        const operation=path.slice('/ios-connect/'.length);if(!['todo/export','todo/import','health'].includes(operation))return json(404,{error:'没有这个连接操作。'});
        const token=/^Bearer (lfios_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1]||'';
        return json(200,await ios.run(token,operation,await body(req,50000)));
      }
      if((assets[path]||tasteAssets[path]||tableAssets[path]||svgAssets[path]||menuAssets[path]||cornerAssets[path])&&['GET','HEAD'].includes(req.method))return await staticFile(...(assets[path]||tasteAssets[path]||tableAssets[path]||svgAssets[path]||menuAssets[path]||cornerAssets[path]));
      if(path==='/login'&&req.method==='GET'){if(session(req)){res.writeHead(303,{Location:'/'});return res.end();}return await staticFile('login.html','text/html');}
      if(path==='/session'&&req.method==='POST') {
        if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
        if(demo)return json(200,{ok:true});
        const key=req.socket.remoteAddress;const now=Date.now();const old=attempts.get(key);const record=old&&old.until>now?old:{count:0,until:now+600000};
        if(record.count>=15)return json(429,{error:'试太多次了，歇十分钟再来。'});
        const data=await body(req);record.count++;attempts.set(key,record);
        if(attempts.size>1000)for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
        if(typeof data.password!=='string'||!equal(data.password,config.password))return json(401,{error:'不对。再试试？'});
        attempts.delete(key);
        const value=Buffer.from(JSON.stringify({exp:now+8*3600000,nonce:randomBytes(16).toString('hex')})).toString('base64url');
        res.setHeader('Set-Cookie',`__Host-fridge=${value}.${sign(value)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);return json(200,{ok:true});
      }
      if((path==='/'||path==='/ios/'||path==='/todo'||path==='/todo/'||path==='/notifications'||path==='/notifications/'||path==='/haptics'||path==='/haptics/'||path==='/corner'||path==='/corner/'||path==='/taste-lab'||path==='/taste-lab/'||path==='/table'||path==='/table/'||path==='/svg-lab'||path==='/svg-lab/')&&['GET','HEAD'].includes(req.method)) {
        if(!session(req)){res.writeHead(303,{Location:'/login'});return res.end();}
        return await staticFile(path==='/'?'index.html':path==='/ios/'?'ios.html':path.startsWith('/todo')?'todo.html':path.startsWith('/notifications')?'notifications.html':path.startsWith('/haptics')?'haptics.html':path.startsWith('/corner')?'corner.html':path.startsWith('/table')?'table.html':path.startsWith('/svg-lab')?'svg-lab.html':'taste-lab.html','text/html');
      }
      if((path==='/ios/guide'||path==='/finance/guide')&&req.method==='GET'){
        if(!session(req))return json(401,{error:'先开门。'});
        const guide=await readFile(new URL(path==='/ios/guide'?'IOS-SHORTCUTS.md':'PLAID.md',import.meta.url),'utf8');res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});return res.end(guide);
      }
      if(path.startsWith('/api/')) {
        if(!session(req))return json(401,{error:'先开门。'});
        if(path.startsWith('/api/finance/')){
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不启用银行连接。'});
          if(req.method==='GET'){
            if(path==='/api/finance/config')return json(200,await finance.config());
            if(path==='/api/finance/flow')return json(200,await finance.flow());
            if(path==='/api/finance/summary')return json(200,await finance.inspect('finance_summary'));
            if(path==='/api/finance/transactions'){
              const args={};for(const [k,v]of new URL(req.url,'http://local').searchParams){if(Object.hasOwn(args,k))return json(400,{error:'交易筛选条件不对。'});args[k]=['offset','limit'].includes(k)?(v.trim()?Number(v):NaN):v;}
              return json(200,await finance.inspect('finance_transactions',args));
            }
          }
          if(req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,4096);
            if(path==='/api/finance/link')return json(200,await finance.link(data));
            if(path==='/api/finance/exchange')return json(200,await finance.exchange(data));
            if(path==='/api/finance/updated')return json(200,await finance.updated(data));
            if(path==='/api/finance/sync'){if(!data||Array.isArray(data)||Object.keys(data).length)return json(400,{error:'同步不需要额外字段。'});return json(200,await finance.sync());}
            if(path==='/api/finance/disconnect')return json(200,await finance.disconnect(data));
          }
          return json(404,{error:'没有这个银行入口。'});
        }
        if(path.startsWith('/api/ios/')){
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不启用 iPhone 连接。'});
          if(path==='/api/ios/connections'&&req.method==='GET')return json(200,await ios.list());
          if(req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            if(path==='/api/ios/create')return json(200,await ios.issue(await body(req,2048)));
            if(path==='/api/ios/revoke')return json(200,await ios.revoke(await body(req,2048)));
          }
          return json(404,{error:'没有这个连接入口。'});
        }
        if(path.startsWith('/api/todo/')){
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不保存正式清单。'});
          const query=new URL(req.url,'http://local').searchParams;
          if(path==='/api/todo/state'&&req.method==='GET'){
            const args={};for(const [key,value]of query){if(Object.hasOwn(args,key))return json(400,{error:'清单筛选条件不对。'});args[key]=['offset','limit','sinceRevision'].includes(key)?(value.trim()?Number(value):NaN):value;}
            return json(200,await todo.list(args));
          }
          if(path==='/api/todo/item'&&req.method==='GET')return json(200,await todo.get(query.get('id')));
          if(path==='/api/todo/backup'&&req.method==='GET'){
            res.setHeader('Content-Disposition','attachment; filename="little-fridge-todo-list.json"');return json(200,await todo.exportState());
          }
          if(path==='/api/todo/action'&&req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,60000);return json(200,await todo.perform(data?.tool,data?.args,'human'));
          }
          return json(404,{error:'这里什么都没有。'});
        }
        if(path.startsWith('/api/push/')){
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不启用正式通知。'});
          if(path==='/api/push/config'&&req.method==='GET')return json(200,await push.config());
          if(path==='/api/push/feeding'&&req.method==='GET')return json(200,await push.inspect());
          if(req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,path==='/api/push/routines/save'?20000:8192);
            if(path==='/api/push/routines')return json(200,await push.routines(data.endpoint));
            if(path==='/api/push/routines/save')return json(200,await push.saveRoutines(data));
            if(path==='/api/push/device')return json(200,await push.device(data.endpoint));
            if(path==='/api/push/subscribe')return json(200,await push.subscribe(data.subscription));
            if(path==='/api/push/settings')return json(200,await push.settings(data.endpoint,data.prefs));
            if(path==='/api/push/unsubscribe')return json(200,await push.unsubscribe(data.endpoint));
            if(path==='/api/push/test')return json(200,await push.test(data.endpoint,data.requestId));
            if(path==='/api/push/feed')return json(200,await push.feed(data));
          }
          return json(404,{error:'找不到这个通知入口。'});
        }
        if(path.startsWith('/api/corner/')) {
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不保存私人角落。'});
          if(path==='/api/corner/nest'&&req.method==='GET')return json(200,await corner.nestInspect());
          if(path==='/api/corner/nest'&&req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,2048);return json(200,await corner.nestAction(data?.tool,data?.args));
          }
          if(path==='/api/corner/weather'&&req.method==='GET')return json(200,await weather.read());
          if(path==='/api/corner/state'&&req.method==='GET')return json(200,await corner.inspect());
          if(path==='/api/corner/visit'&&req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            return json(200,await corner.visit(await body(req,1024)));
          }
          return json(404,{error:'这里没有日记正文入口。'});
        }
        if(path.startsWith('/api/svg-lab/')) {
          if(demo||demoData||!store.persistent)return json(403,{error:'体验版不调用付费绘图模型。'});
          if(path==='/api/svg-lab/config'&&req.method==='GET')return json(200,await svgLab.config());
          const query=new URL(req.url,'http://local').searchParams;
          if(path==='/api/svg-lab/round'&&req.method==='GET')return json(200,await svgLab.get(query.get('id')));
          if(path==='/api/svg-lab/image'&&req.method==='GET'){
            const data=await svgLab.image(query.get('id'),query.get('slot'));
            res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'");
            if(query.get('download')==='1')res.setHeader('Content-Disposition','attachment; filename="fridge-art-'+query.get('id')+'-'+Number(query.get('slot'))+'.svg"');
            res.writeHead(200,{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'no-store'});return res.end(data);
          }
          if(path==='/api/svg-lab/backup'&&req.method==='GET'){
            res.setHeader('Content-Disposition','attachment; filename="fridge-svg-lab-records.json"');return json(200,await svgLab.exportState());
          }
          if(req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            if(path==='/api/svg-lab/generate')return json(200,await svgLab.generate(await body(req,2900000)));
            if(path==='/api/svg-lab/recover')return json(200,await svgLab.recover(await body(req,5700000)));
            if(path==='/api/svg-lab/choose')return json(200,await svgLab.choose(await body(req,4096)));
          }
          return json(404,{error:'找不到这个试画入口。'});
        }
        if(path.startsWith('/api/menu/')) {
          if(demo||demoData||!store.persistent)return json(403,{error:'体验冰箱不启用正式菜单生成。'});
          if(path==='/api/menu/config'&&req.method==='GET')return json(200,await menuPlanner.config());
          if(path==='/api/menu/state'&&req.method==='GET')return json(200,await menuPlanner.inspect(new URL(req.url,'http://local').searchParams.get('id')||undefined));
          if(path==='/api/menu/backup'&&req.method==='GET'){
            res.setHeader('Content-Disposition','attachment; filename="little-fridge-menu-plans.json"');return json(200,await menuPlanner.exportState());
          }
          if(path==='/api/menu/action'&&req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,4096);return json(200,await menuPlanner.perform(data.tool,data.args,'human'));
          }
          return json(404,{error:'找不到这个菜单入口。'});
        }
        if(path.startsWith('/api/table/')) {
          if(demo||demoData||!store.persistent)return json(403,{error:'体验冰箱不启用正式餐桌。'});
          if(path==='/api/table/config'&&req.method==='GET')return json(200,await diningTable.config());
          if(path==='/api/table/state'&&req.method==='GET'){
            const q=new URL(req.url,'http://local').searchParams;return json(200,await diningTable.webState({mealId:q.get('mealId')||undefined,dishId:q.get('dishId')||undefined}));
          }
          if((path==='/api/table/history'||path==='/api/table/comments')&&req.method==='GET'){
            const args={};for(const [key,value]of new URL(req.url,'http://local').searchParams){if(Object.hasOwn(args,key))return json(400,{error:'查询条件不对。'});args[key]=['offset','limit'].includes(key)?(value.trim()?Number(value):NaN):value;}
            return json(200,await diningTable.perform(path.endsWith('/history')?'table_history':'table_comments',args,'human'));
          }
          if(path==='/api/table/backup'&&req.method==='GET'){
            res.setHeader('Content-Disposition','attachment; filename="little-fridge-dining-table.json"');
            return json(200,await diningTable.exportState());
          }
          if(path==='/api/table/action'&&req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            const data=await body(req,4096);return json(200,await diningTable.perform(data.tool,data.args,'human'));
          }
          return json(404,{error:'找不到这个餐桌入口。'});
        }
        if(path.startsWith('/api/taste-lab/')) {
          if(demo||demoData||!store.persistent)return json(403,{error:"体验版不调用付费模型。用正式冰箱，或者先看看示例。"});
          if(path==='/api/taste-lab/config'&&req.method==='GET')return json(200,await tasteLab.config());
          if(path==='/api/taste-lab/round'&&req.method==='GET')return json(200,await tasteLab.get(new URL(req.url,'http://local').searchParams.get('id')));
          if(req.method==='POST'){
            if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
            if(path==='/api/taste-lab/compare')return json(200,await tasteLab.compare(await body(req,4096)));
            if(path==='/api/taste-lab/choose')return json(200,await tasteLab.choose(await body(req,4096)));
          }
          return json(404,{error:'找不到这个试吃入口。'});
        }
        if(path==='/api/state'&&req.method==='GET')return json(200,{...store.snapshot(),zones:ZONES,demo:demo||demoData,preview:demo,canImport:!demo&&!demoData&&store.canRestore()});
        if(path==='/api/backup'&&req.method==='GET') {
          const backup=createBackup(await store.exportState(),demo||demoData?'demo':'persistent');
          res.setHeader('Content-Disposition',`attachment; filename="little-fridge-${new Date().toISOString().replace(/[:.]/g,'-')}.json"`);
          return json(200,backup);
        }
        if((path==='/api/import/validate'||path==='/api/import')&&req.method==='POST') {
          if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
          const data=await body(req,BACKUP_MAX_BYTES);
          const parsed=parseBackup(data.backup);
          if(path==='/api/import/validate')return json(200,{ok:true,sha256:parsed.sha256,counts:parsed.counts,sourceRevision:parsed.revision,targetRevision:store.snapshot().revision,canImport:!demo&&!demoData&&store.canRestore()});
          if(demo||demoData)return json(409,{error:'体验版不接收正式导入。请先配置持久磁盘，再导入。'});
          if(data.sha256!==parsed.sha256)return json(400,{error:'请先检查备份内容，再确认导入。'});
          const restored=await store.restore(parsed.state,data.expectedRevision);
          return json(200,{ok:true,revision:restored.revision,sha256:parsed.sha256,counts:parsed.counts,message:'都留好了。原来的食物、纸条和日记已经搬进来了。'});
        }
        if(path==='/api/note-author'&&req.method==='POST') {
          if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
          const data=await body(req);
          return json(200,await store.setNoteAuthor(data.id,data.author,data.expectedRevision));
        }
        if(path==='/api/action'&&req.method==='POST') {
          if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
          const data=await body(req);return json(200,await store.perform(data.tool,data.args,'human'));
        }
        if(path==='/api/logout'&&req.method==='POST') {
          if(!sameOrigin())return json(403,{error:'请回到冰箱网页操作。'});
          res.setHeader('Set-Cookie','__Host-fridge=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return json(200,{ok:true});
        }
      }
      return json(404,{error:'这里什么都没有。'});
    }catch(error){if(!res.headersSent)json(error.status||400,{error:error.code?'没存上。再试一次？':(error.message||'没存上。再试一次？')});else res.end();}
  });
}

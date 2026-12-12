import {ROUTINE_DEFAULTS,ROUTINE_KINDS,validateRoutines,routineDue,routineText} from './routine-schedule.mjs';
import {NEST_COPY,NEST_MODES} from './nest.mjs';
import webpush from 'web-push';
import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash,createECDH,ECDH} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const hash=s=>createHash('sha256').update(s).digest('hex');
const uuid=v=>typeof v==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const minute=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
export const PUSH_DEFAULTS={enabled:true,bell:true,notes:false,dishes:false,expiry:false,feeding:false,quiet:true,quietStart:'22:00',quietEnd:'08:00',expiryTime:'10:00',expiryDays:2,breakfast:'08:30',dinner:'18:30'};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
export const PUSH_TOOLS=[
 {name:'fridge_ring_bell',description:"给已开启门铃的设备发送固定的回家通知。无正文，无日记内容。requestId 用新 UUID，重试沿用原编号；遵守免打扰和频率上限。返回 accepted 只表示推送服务接受，不保证送达。",inputSchema:schema({requestId:{type:'string',format:'uuid'}},['requestId'])},
 {name:'pet_feed',description:"记录小苔已喂早餐或晚餐，按 Irvine 当地日期保存；取消这顿饭之后的提醒。重试沿用 requestId。不扣食物库存。",inputSchema:schema({requestId:{type:'string',format:'uuid'},slot:{type:'string',enum:['breakfast','dinner']}},['requestId','slot'])}
];
export const PUSH_INSTRUCTIONS="通知只在设备主动订阅并开启对应分类时发送，遵守免打扰。fridge_ring_bell 只发固定回家提示，不发自定义正文或日记。推送可能延迟，不保证对方看到了。pet_feed 是喂食记录，不是实际喂食；必须确认已经喂过才调用。";
export function validEndpoint(value){
 if(typeof value!=='string'||value.length>3000)throw fail(400,'推送订阅地址不对。');let u;try{u=new URL(value);}catch{throw fail(400,'推送订阅地址不对。');}
 const h=u.hostname,allowed=['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(h)||h.endsWith('.push.apple.com')||h.endsWith('.notify.windows.com');
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!allowed)throw fail(400,'暂不支持这个推送服务地址。');return value;
}
function key(value,bytes){if(typeof value!=='string'||!/^[A-Za-z0-9_-]+$/.test(value))throw fail(400,'订阅密钥格式不对。');const b=Buffer.from(value,'base64url');if(b.length!==bytes||b.toString('base64url')!==value)throw fail(400,'订阅密钥格式不对。');return b;}
function subscription(raw){if(!raw||typeof raw!=='object')throw fail(400,'请从当前设备开启通知。');const endpoint=validEndpoint(raw.endpoint);key(raw.keys?.auth,16);const publicKey=key(raw.keys?.p256dh,65);try{ECDH.convertKey(publicKey,'prime256v1');}catch{throw fail(400,'订阅公钥不对。');}return {endpoint,keys:{p256dh:raw.keys.p256dh,auth:raw.keys.auth}};}
function preferences(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==Object.keys(PUSH_DEFAULTS).length||Object.keys(raw).some(k=>!Object.hasOwn(PUSH_DEFAULTS,k)))throw fail(400,'通知设置字段不对。');for(const k of ['enabled','bell','notes','dishes','expiry','feeding','quiet'])if(typeof raw[k]!=='boolean')throw fail(400,'通知开关不对。');for(const k of ['quietStart','quietEnd','expiryTime','breakfast','dinner'])if(!time(raw[k]))throw fail(400,'请用 HH:MM 设置提醒时间。');if(!Number.isInteger(raw.expiryDays)||raw.expiryDays<0||raw.expiryDays>7)throw fail(400,'日期提醒提前天数应为 0–7。');return structuredClone(raw);}
function local(now){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));return {day:`${parts.year}-${parts.month}-${parts.day}`,minute:Number(parts.hour)*60+Number(parts.minute)};}
function quiet(p,m){if(!p.quiet||p.quietStart===p.quietEnd)return false;const a=minute(p.quietStart),b=minute(p.quietEnd);return a<b?m>=a&&m<b:m>=a||m<b;}
const bodies={bell:"他给你留了消息。回家看看。",notes:"门上多了一点心意。",dishes:"桌上有新菜，给你留着呢。",expiry:"冰箱里有东西快到日期了，看看。",feeding:"小苔的饭点到了。喂过了记得记一下。",test:'通知接好了。欢迎回家 🤍'};
const paths={bell:'/',notes:'/',dishes:'/table/',expiry:'/#inside',feeding:'/notifications/#feeding',routine:'/notifications/#routines',test:'/notifications/'};
export function createPush({env=process.env,store,send=webpush.sendNotification.bind(webpush),now=()=>Date.now()}={}){
 const enabled=env.FRIDGE_PUSH_ENABLED==='true'&&!!env.FRIDGE_DATA_DIR,folder=env.FRIDGE_DATA_DIR&&join(env.FRIDGE_DATA_DIR,'push'),file=folder&&join(folder,'state.json'),keyFile=folder&&join(folder,'vapid.json');let state,keys,loading,queue=Promise.resolve();
 const serial=fn=>{const task=queue.then(fn);queue=task.catch(()=>{});return task;};
 async function atomic(path,value){const temp=path+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(value),{mode:0o600});await rename(temp,path);}finally{await unlink(temp).catch(()=>{});}}
 async function save(next){await atomic(file,next);state=next;}
 async function load(){if(!enabled)throw fail(503,'通知尚未启用，请配置 FRIDGE_PUSH_ENABLED 和持久磁盘。');if(!loading)loading=(async()=>{
 await mkdir(folder,{recursive:true});try{const bytes=await readFile(keyFile);if(bytes.length>2000)throw Error('Bad keys');keys=JSON.parse(bytes);const privateKey=key(keys.privateKey,32),publicKey=key(keys.publicKey,65),ec=createECDH('prime256v1');ec.setPrivateKey(privateKey);if(!ec.getPublicKey().equals(publicKey))throw Error('Bad keys');}catch(e){if(e.code!=='ENOENT')throw fail(503,'推送密钥暂时读不了，原文件保留，不会自动更换。');try{await readFile(file);throw fail(503,'已有订阅但推送密钥丢失，请恢复原密钥文件，不会自动重置。');}catch(missing){if(missing.code!=='ENOENT')throw missing;}keys=webpush.generateVAPIDKeys();await atomic(keyFile,keys);}
 try{const bytes=await readFile(file);if(bytes.length>6*1024*1024)throw Error('Too large');state=JSON.parse(bytes);if(state?.version!==1||!Array.isArray(state.devices)||state.devices.length>20||!Array.isArray(state.receipts)||state.receipts.length>10000||!Array.isArray(state.feeds)||state.feeds.length>5000)throw Error('Bad state');const ids=new Set();for(const d of state.devices){const s=subscription(d.subscription);preferences(d.prefs);if(d.id!==hash(s.endpoint)||ids.has(d.id)||!Number.isFinite(Date.parse(d.at)))throw Error('Bad device');ids.add(d.id);if(d.routines!==undefined){validateRoutines(d.routines);if(!Number.isSafeInteger(d.routineRevision)||d.routineRevision<1)throw Error('Bad routine revision');}if(d.routineRequest!==undefined){const r=d.routineRequest;if(!uuid(r.id)||!/^[a-f0-9]{64}$/.test(r.hash)||r.revision!==d.routineRevision)throw Error('Bad routine request');}}const seen=new Set();for(const r of state.receipts){if(typeof r.key!=='string'||r.key.length>250||seen.has(r.key)||!Number.isFinite(Date.parse(r.at))||!['reserved','accepted','failed','expired','quiet','limit','off'].includes(r.status))throw Error('Bad receipt');seen.add(r.key);}const feedIds=new Set();for(const f of state.feeds){if(!uuid(f.id)||feedIds.has(f.id)||!['breakfast','dinner'].includes(f.slot)||!/^\d{4}-\d{2}-\d{2}$/.test(f.day)||!Number.isFinite(Date.parse(f.at)))throw Error('Bad feed');feedIds.add(f.id);}}
 catch(e){if(e.code!=='ENOENT')throw fail(503,'通知记录暂时读不了，原文件保留，不会自动清空。');state={version:1,devices:[],receipts:[],feeds:[]};}
 })();await loading;}
 const feeds=()=>({today:local(now()).day,records:state.feeds.slice(-20).reverse().map(f=>({slot:f.slot,day:f.day,at:f.at}))});
 async function config(){if(!enabled)return {ready:false,message:'通知尚未启用。'};await load();return {ready:true,publicKey:keys.publicKey,defaults:PUSH_DEFAULTS,timezone:'America/Los_Angeles'};}
 async function device(endpoint){await load();await queue;const d=state.devices.find(d=>d.id===hash(validEndpoint(endpoint)));return {subscribed:!!d,prefs:d?structuredClone(d.prefs):PUSH_DEFAULTS,...feeds()};}
 async function subscribe(raw){const s=subscription(raw);await load();return serial(async()=>{const next=structuredClone(state),id=hash(s.endpoint),old=next.devices.find(d=>d.id===id);if(old)old.subscription=s;else{if(next.devices.length>=20)throw fail(409,'已订阅 20 台设备，请先关闭旧设备。');next.devices.push({id,subscription:s,at:new Date(now()).toISOString(),prefs:structuredClone(PUSH_DEFAULTS)});}await save(next);return {subscribed:true,prefs:structuredClone((old||next.devices.at(-1)).prefs),...feeds()};});}
 async function settings(endpoint,raw){const p=preferences(raw);await load();return serial(async()=>{const next=structuredClone(state),d=next.devices.find(d=>d.id===hash(validEndpoint(endpoint)));if(!d)throw fail(404,'请先在这台设备开启通知。');d.prefs=p;await save(next);return {prefs:p};});}
 async function unsubscribe(endpoint){await load();return serial(async()=>{const next=structuredClone(state),id=hash(validEndpoint(endpoint));next.devices=next.devices.filter(d=>d.id!==id);await save(next);return {ok:true};});}
 async function routines(endpoint){await load();await queue;const d=state.devices.find(d=>d.id===hash(validEndpoint(endpoint)));if(!d)throw fail(404,'请先在这台设备开启通知。');return {revision:d.routineRevision||0,schedules:structuredClone(d.routines||ROUTINE_DEFAULTS),timezone:'America/Los_Angeles'};}
 async function saveRoutines(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==4||Object.keys(raw).some(k=>!['endpoint','requestId','expectedRevision','schedules'].includes(k))||!uuid(raw.requestId)||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<0)throw fail(400,'日常提醒字段不对。');
 const id=hash(validEndpoint(raw.endpoint)),schedules=validateRoutines(raw.schedules),fingerprint=hash(JSON.stringify({schedules,expectedRevision:raw.expectedRevision}));await load();return serial(async()=>{
 const next=structuredClone(state),d=next.devices.find(d=>d.id===id);if(!d)throw fail(404,'请先在这台设备开启通知。');
 if(d.routineRequest?.id===raw.requestId){if(d.routineRequest.hash!==fingerprint)throw fail(409,'这个保存编号的内容变了。');return {revision:d.routineRevision};}
 if((d.routineRevision||0)!==raw.expectedRevision)throw fail(409,'日常提醒有变化，重新读取后再改。');
 d.routines=schedules;d.routineRevision=(d.routineRevision||0)+1;d.routineRequest={id:raw.requestId,hash:fingerprint,revision:d.routineRevision};await save(next);return {revision:d.routineRevision};
 });}
 // Durable at-most-once attempts: reserve before network; crashes and unknown outcomes never replay automatically.
 async function deliver(type,eventId,{only,force=false,body=bodies[type],url=paths[type],routine}={}){await load();return serial(async()=>{
 const next=structuredClone(state),stamp=new Date(now()).toISOString(),here=local(now()),m=here.minute,targets=[],counts={accepted:0,failed:0,expired:0,skipped:0};
 if(['bell','test','nest'].includes(type)){const globalKey='event:'+type+':'+eventId;if(next.receipts.some(r=>r.key===globalKey))return {...counts,duplicate:true};if(next.receipts.length>=9900)throw fail(429,'通知记录已满。');if(['bell','nest'].includes(type)&&next.receipts.filter(r=>(r.key.startsWith('event:bell:')||r.key.startsWith('event:nest:'))&&now()-Date.parse(r.at)<3600000).length>=6)throw fail(429,"一小时最多 6 次门铃，歇一会儿。");next.receipts.push({key:globalKey,at:stamp,status:'reserved'});}
 if(type==='feeding'&&next.feeds.some(f=>f.day+'-'+f.slot===eventId))return {...counts,alreadyFed:true};
 // Keep 90 days of receipts. Daily quotas are retained; full ledgers fail closed.
 next.receipts=next.receipts.filter(r=>now()-Date.parse(r.at)<90*86400000);
 for(const d of next.devices){if(only&&d.id!==only)continue;let notificationBody=body;if(type==='routine'){const plan=d.routines?.[routine?.kind];if(routine?.day!==here.day||!routineDue(plan,here,routine?.slot))continue;notificationBody=routineText(plan,here.day,routine.slot);}const k=type+':'+eventId+':'+d.id;if(next.receipts.some(r=>r.key===k)){counts.skipped++;continue;}
 if(next.receipts.length>=10000)throw fail(429,'通知记录已满，请先备份和整理。');let status='reserved';if(!d.prefs.enabled||type!=='test'&&!(type==='routine'||d.prefs[type==='nest'?'bell':type]))status='off';else if(!force&&quiet(d.prefs,m))status='quiet';else if(next.receipts.filter(r=>r.key.endsWith(':'+d.id)&&r.status!=='off'&&r.status!=='quiet'&&now()-Date.parse(r.at)<86400000).length>=100)status='limit';
 const receipt={key:k,at:stamp,status};next.receipts.push(receipt);if(status==='reserved')targets.push({device:d,receipt,body:notificationBody});else counts.skipped++;
 }
 if(!targets.length){await save(next);return counts;}await save(next);
 const origin=env.FRIDGE_PUBLIC_ORIGIN||env.RENDER_EXTERNAL_URL;let subject;try{const u=new URL(origin);if(u.protocol!=='https:'||u.username||u.password)throw Error();subject=u.origin;}catch{throw fail(503,'通知需要有效的 HTTPS 公网地址。');}
 await Promise.all(targets.map(async({device:d,receipt:r,body:notificationBody})=>{try{await send(d.subscription,JSON.stringify({type,title:'小冰箱',body:notificationBody,url,tag:hash(type+':'+eventId).slice(0,32)}),{TTL:300,urgency:'normal',timeout:8000,vapidDetails:{subject,publicKey:keys.publicKey,privateKey:keys.privateKey}});r.status='accepted';counts.accepted++;}catch(e){if([404,410].includes(e.statusCode)){r.status='expired';counts.expired++;next.devices=next.devices.filter(x=>x.id!==d.id);}else{r.status='failed';counts.failed++;}}}));await save(next);return counts;
 });}
 async function ring(requestId){if(!uuid(requestId))throw fail(400,'请保留本次门铃 UUID。');return deliver('bell',requestId);}
 async function test(endpoint,requestId){if(!uuid(requestId))throw fail(400,'请保留本次测试 UUID。');return deliver('test',requestId,{only:hash(validEndpoint(endpoint)),force:true});}
 async function feed({requestId,slot}={}){if(!uuid(requestId)||!['breakfast','dinner'].includes(slot))throw fail(400,'请选择早餐或晚餐，并保留本次编号。');await load();return serial(async()=>{const old=state.feeds.find(f=>f.id===requestId);if(old){if(old.slot!==slot)throw fail(409,'原喂食编号的内容变了。');return feeds();}if(state.feeds.length>=5000)throw fail(409,'喂食记录已满，请先备份。');const next=structuredClone(state);next.feeds.push({id:requestId,slot,day:local(now()).day,at:new Date(now()).toISOString()});await save(next);return feeds();});}
 async function inspect(){await load();await queue;return feeds();}
 async function perform(name,args={},actor='agent'){const tool=PUSH_TOOLS.find(t=>t.name===name);if(!tool||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k))||tool.inputSchema.required.some(k=>!Object.hasOwn(args,k)))throw fail(400,'通知字段不对。');if(name==='fridge_ring_bell'){if(actor!=='agent')throw fail(403,'门铃通过 MCP 使用。');return ring(args.requestId);}return feed(args);}
 async function after(name,result){if(!enabled)return;try{if(name==='corner_nest_set'&&!result.duplicate&&result.active&&result.lastEvent?.actor==='agent'&&Object.hasOwn(NEST_MODES,result.mode)&&uuid(result.lastEvent.id))await deliver('nest',result.lastEvent.id,{body:NEST_COPY.agent.push[result.mode],url:'/corner/#nest'});if(['fridge_place_magnet','fridge_write_note'].includes(name))await deliver('notes','revision-'+result.revision);if(['table_serve','table_serve_again'].includes(name)&&result.status==='ready')await deliver('dishes',result.id);}catch{/* Original saved operations must never fail because a push service is unavailable. */}}
 async function tick(){if(!enabled)return;await load();const info=await serial(async()=>({devices:structuredClone(state.devices),fed:structuredClone(state.feeds)})),l=local(now()),dateUTC=Date.parse(l.day+'T00:00:00Z');const due=t=>l.minute>=minute(t)&&l.minute-minute(t)<30;
 for(const d of info.devices){for(const kind of ROUTINE_KINDS){const plan=d.routines?.[kind];if(plan)for(const slot of plan.times)if(routineDue(plan,l,slot))await deliver('routine',kind+'-'+l.day+'-'+slot.replace(':',''),{only:d.id,routine:{kind,day:l.day,slot}});}const p=d.prefs;if(p.expiry&&due(p.expiryTime)&&store?.snapshot().foods.some(f=>{const delta=(Date.parse(f.expiresOn+'T00:00:00Z')-dateUTC)/86400000;return f.kind==='real'&&f.quantity>0&&Number.isFinite(delta)&&delta>=0&&delta<=p.expiryDays;}))await deliver('expiry',l.day,{only:d.id});
 if(p.feeding)for(const slot of ['breakfast','dinner'])if(due(p[slot])&&!info.fed.some(f=>f.day===l.day&&f.slot===slot))await deliver('feeding',l.day+'-'+slot,{only:d.id});
 }
 }
 return {config,device,subscribe,settings,unsubscribe,routines,saveRoutines,test,feed,inspect,perform,after,tick};
}

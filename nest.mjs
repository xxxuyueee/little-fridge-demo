import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const uuid=v=>typeof v==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
export const NEST_MODES={lean:{label:'靠靠',guidance:'轻触，语气稍软。还能聊事情。'},nest:{label:'窝窝',guidance:'全抱，很黏，不主动建议任务，不催樾做任何事。'},sleep:{label:'睡睡',guidance:'话最少，一下一下，呼吸。'}};
export const NEST_COPY={human:{lean:'我要靠靠🥺',nest:'可以窝窝吗🥺👉👈',sleep:'我困困了...',end:{lean:'不想靠了😾',nest:'不想窝了😾',sleep:'不想睡了😾'},push:{lean:'樾想靠靠💓',nest:'樾想窝窝💓',sleep:'樾想睡睡💓'}},agent:{lean:'过来。不用说话。',nest:'我接着你。什么都不用做。',sleep:'闭眼。我在。',end:{lean:'好了。起来了。',nest:'好了。起来了。',sleep:'好了。起来了。'},push:{lean:'涧想靠靠 🤍',nest:'涧想窝窝 🤍',sleep:'涧想睡睡 🤍'}}};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const requestId={type:'string',format:'uuid'},expectedRevision={type:'integer',minimum:0};
export const NEST_TOOLS=[
 {name:'corner_nest_guidance',description:'只读当前陪伴提示，返回 active、mode、guidance；未开启或起来了时 guidance 为 null。不含邀请、时间、版本或日记，不切档、不发推送。无需参数。',inputSchema:schema({})},
 {name:'corner_nest_inspect',description:'看靠靠／窝窝／睡睡当前状态、发起人的原话和 revision，不含日记。没有倒计时。',inputSchema:schema({})},
 {name:'corner_nest_set',description:'涧发起或换到靠靠(lean)、窝窝(nest)、睡睡(sleep)。用 inspect 的 expectedRevision，requestId 为新 UUID；重试沿用。向已开启门铃的设备发送对应邀请，受免打扰限制。不会自动结束。',inputSchema:schema({requestId,expectedRevision,mode:{type:'string',enum:Object.keys(NEST_MODES)}},['requestId','expectedRevision','mode'])},
 {name:'corner_nest_end',description:'涧说「起来了」，结束当前窝窝。先 inspect 获取 expectedRevision；重试沿用 requestId。',inputSchema:schema({requestId,expectedRevision},['requestId','expectedRevision'])}
];
export const NEST_INSTRUCTIONS='靠靠／窝窝／睡睡由樾在网页、涧在 MCP 任一方发起。只需陪伴提示时用 corner_nest_guidance，返回当前 active、mode、guidance，未开启时 guidance 为 null；corner_nest_inspect 读取完整状态和原话；依 guidance 调整陪伴语气，没有计时器，不自动结束，只有明确说起来了才调用 corner_nest_end。切档与结束前读取 revision，冲突先重读。推送不保证对方已看到；樾发起的邀请在工具读取时收到，不会唤醒未运行的聊天。';
function object(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw fail(400,'窝窝字段不对。');}
const validTime=t=>typeof t==='string'&&Number.isFinite(Date.parse(t));
function validateEvent(e){if(!e||!uuid(e.id)||!['human','agent'].includes(e.actor)||!(typeof e.mode==='string'&&Object.hasOwn(NEST_MODES,e.mode))||!['set','end'].includes(e.action)||!validTime(e.at))throw Error('Invalid event');}
export function createNest({env=process.env,now=()=>Date.now()}={}){
 const directory=env.FRIDGE_DATA_DIR,file=directory&&join(directory,'corner-nest.json');let state,loading,queue=Promise.resolve();
 const serial=fn=>{const task=queue.then(fn);queue=task.catch(()=>{});return task;};
 function view(s){const e=s.lastEvent,copy=e&&NEST_COPY[e.actor];return {revision:s.revision,active:s.active,mode:s.mode,label:s.mode?NEST_MODES[s.mode].label:null,startedAt:s.startedAt,lastEvent:e?{...e,name:e.actor==='human'?'樾':'涧',text:e.action==='end'?copy.end[e.mode]:copy[e.mode],invitation:e.action==='set'?copy.push[e.mode]:null}:null,guidance:s.active?NEST_MODES[s.mode].guidance:null};}
 function validate(s){if(s?.version!==1||!Number.isSafeInteger(s.revision)||s.revision<0||typeof s.active!=='boolean'||s.mode!==null&&!(typeof s.mode==='string'&&Object.hasOwn(NEST_MODES,s.mode))||s.startedAt!==null&&!validTime(s.startedAt)||!Array.isArray(s.requests)||s.requests.length>5000)throw Error('Invalid state');if(s.lastEvent!==null)validateEvent(s.lastEvent);if(s.active&&(!s.mode||!s.startedAt||s.lastEvent?.action!=='set'||s.lastEvent.mode!==s.mode)||!s.active&&(s.mode!==null||s.startedAt!==null)||s.revision>0&&!s.lastEvent)throw Error('Invalid active state');const ids=new Set();for(const r of s.requests){if(!uuid(r.id)||ids.has(r.id)||!/^[a-f0-9]{64}$/.test(r.hash)||!r.result||!Number.isSafeInteger(r.result.revision)||r.result.revision<1||r.result.revision>s.revision)throw Error('Invalid request');ids.add(r.id);}return s;}
 async function load(){if(!directory)throw fail(503,'窝窝需要持久磁盘。');if(!loading)loading=(async()=>{try{const bytes=await readFile(file);if(bytes.length>8*1024*1024)throw Error('Too large');state=validate(JSON.parse(bytes));}catch(e){if(e.code!=='ENOENT')throw fail(503,'窝窝暂时没读到，原记录还在。');state={version:1,revision:0,active:false,mode:null,startedAt:null,lastEvent:null,requests:[]};}})();await loading;}
 async function save(next){const temp=file+'.'+randomUUID()+'.tmp';try{await mkdir(directory,{recursive:true});const encoded=JSON.stringify(next);if(Buffer.byteLength(encoded)>8*1024*1024)throw Error('Full');await writeFile(temp,encoded,{mode:0o600});await rename(temp,file);}catch{throw fail(503,'没存上。再试一次？');}finally{await unlink(temp).catch(()=>{});}state=next;}
 async function inspect(){await load();await queue;return view(state);}
 async function perform(name,args={},actor='agent'){
 const tool=NEST_TOOLS.find(t=>t.name===name);if(!tool)throw fail(400,'窝窝操作不对。');object(args,Object.keys(tool.inputSchema.properties));if(tool.inputSchema.required.some(k=>!Object.hasOwn(args,k)))throw fail(400,'窝窝字段没填全。');if(name==='corner_nest_inspect')return inspect();if(name==='corner_nest_guidance'){const {active,mode,guidance}=await inspect();return {active,mode,guidance};}
 if(!uuid(args.requestId)||!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision<0||name==='corner_nest_set'&&!(typeof args.mode==='string'&&Object.hasOwn(NEST_MODES,args.mode)))throw fail(400,'窝窝档位或编号不对。');if(!['human','agent'].includes(actor))throw fail(400,'窝窝发起人不对。');
 const fingerprint=createHash('sha256').update(JSON.stringify([name,actor,args.expectedRevision,args.mode??null])).digest('hex');await load();return serial(async()=>{
 const old=state.requests.find(r=>r.id===args.requestId);if(old){if(old.hash!==fingerprint)throw fail(409,'这次窝窝的内容变了。');return {...structuredClone(old.result),duplicate:true};}
 if(args.expectedRevision!==state.revision)throw fail(409,'窝窝有变化了，看看现在是哪一档。');if(name==='corner_nest_end'&&!state.active)throw fail(409,'已经起来了。');if(state.requests.length>=5000)throw fail(409,'窝窝记录满了，请先备份。');
 const next=structuredClone(state),at=new Date(now()).toISOString(),setting=name==='corner_nest_set',mode=setting?args.mode:state.mode;
 next.revision++;next.lastEvent={id:args.requestId,actor,mode,action:setting?'set':'end',at};next.active=setting;next.mode=setting?mode:null;next.startedAt=setting?(state.startedAt||at):null;
 const result=view(next);next.requests.push({id:args.requestId,hash:fingerprint,result});await save(next);return result;
 });}
 return {inspect,perform};
}

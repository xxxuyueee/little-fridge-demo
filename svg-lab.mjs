import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {safeSvg} from './svg-safe.mjs';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const uuid=v=>typeof v==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
const hash=s=>createHash('sha256').update(s).digest('hex');
export const SVG_MODELS={styles:{model:'recraftv4_styles_vector',family:'styles',label:'V4 Styles Vector',units:50,reference:true},standard:{model:'recraftv4_1_vector',family:'v41',label:'V4.1 Vector',units:80,reference:false},pro:{model:'recraftv4_styles_pro_vector',family:'styles',label:'V4 Styles Pro Vector',units:120,reference:true}};
export const SVG_BUDGET_UNITS=5000;
function reference(data){
 if(!data)return null;if(typeof data!=='string'||data.length>2800000)throw fail(400,'参考图请控制在 2 MB 以内。');const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);if(!match)throw fail(400,'只接受本地 PNG、JPEG 或 WebP 参考图。');
 const bytes=Buffer.from(match[2],'base64');if(bytes.length>2*1024*1024||bytes.toString('base64')!==match[2])throw fail(400,'参考图文件不完整或太大。');
 const valid=match[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):match[1]==='jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';if(!valid)throw fail(400,'参考图格式与文件内容不一致。');return {hash:hash(data),data};
}
function request(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['requestId','name','prompt','model','match','reference'].includes(k))||!uuid(raw.requestId)||!Object.hasOwn(SVG_MODELS,raw.model)||!['precise','flexible'].includes(raw.match))throw fail(400,'请按试画表单填写，并保留本次请求编号。');
 for(const [key,max] of [['name',60],['prompt',1600]])if(typeof raw[key]!=='string'||!raw[key].trim()||raw[key].length>max)throw fail(400,'请填写物品名和 1600 字以内的描述。');
 const ref=reference(raw.reference);if(SVG_MODELS[raw.model].reference&&!ref)throw fail(400,'Styles 模型需要上传一张风格参考图。');
 return {data:{name:raw.name.trim(),prompt:raw.prompt.trim(),model:raw.model,match:raw.match,referenceHash:ref?.hash||null},ref};
}
async function jsonResponse(response,max){const reader=response.body?.getReader();if(!reader)throw Error('Empty response');let total=0,chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error('Too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}return JSON.parse(Buffer.concat(chunks).toString());}
function decode(encoded){
 if(typeof encoded!=='string'||encoded.length>2800000||! /^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw fail(400,'SVG 文件编码不完整或超过 2 MB。');
 const bytes=Buffer.from(encoded,'base64');if(!bytes.length||bytes.length>2*1024*1024||bytes.toString('base64')!==encoded)throw fail(400,'SVG 文件编码不完整或超过 2 MB。');return bytes;
}
function diagnostic(stage,error){
 const labels={provider:'连接 Recraft',response:'读取返回格式',decode:'解码 SVG', 'source-storage':'保存原文件',validation:'检查 SVG','image-storage':'保存显示文件','source-read':'读取原文件'};
 const reason=error.svgReason,detail=reason?'（'+reason.code+(reason.symbol?' / '+reason.symbol:'')+'）':'';
 return (labels[stage]||'处理文件')+'未通过'+detail+'。未自动重试；保留计费记录。';
}
export function createSvgLab({env=process.env,fetchImpl=fetch,now=()=>Date.now(),timeoutMs=120000}={}){
 const directory=env.FRIDGE_DATA_DIR,folder=directory&&join(directory,'svg-lab'),file=folder&&join(folder,'state.json');
 const enabled=env.SVG_LAB_ENABLED==='true'&&!!directory&&!!env.RECRAFT_API_TOKEN;
 let state,loading,queue=Promise.resolve(),busy=false;
 const serial=fn=>{const job=queue.then(fn);queue=job.catch(()=>{});return job;};
 async function atomic(path,content){const temp=path+'.'+randomUUID()+'.tmp';try{await writeFile(temp,content,{mode:0o600});await rename(temp,path);}finally{await unlink(temp).catch(()=>{});}}
 async function save(next){await mkdir(folder,{recursive:true});await atomic(file,JSON.stringify(next));state=next;}
 function validate(s){
 if(s?.version!==1||!Number.isSafeInteger(s.usedUnits)||s.usedUnits<0||typeof s.priceMismatch!=='boolean'||!Array.isArray(s.rounds)||s.rounds.length>60||!Array.isArray(s.styles)||s.styles.length>60)throw Error('Invalid SVG storage');const seen=new Set();let sum=0;
 for(const r of s.rounds){if(!uuid(r.id)||seen.has(r.id)||!['preparing','ready','partial','failed','interrupted'].includes(r.status)||!Number.isSafeInteger(r.reservedUnits)||r.reservedUnits<1||!Number.isSafeInteger(r.accountedUnits)||r.accountedUnits<0||!Number.isFinite(Date.parse(r.at)))throw Error('Invalid round');seen.add(r.id);sum+=r.accountedUnits;
 const d=r.input;if(!d||typeof d.name!=='string'||!d.name.trim()||d.name.length>60||typeof d.prompt!=='string'||d.prompt.length>1600||!Object.hasOwn(SVG_MODELS,d.model)||!['precise','flexible'].includes(d.match)||!(d.referenceHash===null||/^[a-f0-9]{64}$/.test(d.referenceHash)))throw Error('Invalid round input');
 if(!Array.isArray(r.images)||r.images.length>2||r.images.some((image,i)=>!Number.isInteger(image.slot)||image.slot<0||image.slot>1||r.images.slice(0,i).some(x=>x.slot===image.slot)||!Number.isSafeInteger(image.bytes)||image.bytes<1||image.bytes>2*1024*1024||!/^[a-f0-9]{64}$/.test(image.sha256)))throw Error('Invalid images');
 if(r.sources!==undefined&&(!Array.isArray(r.sources)||r.sources.length>2||r.sources.some((x,i)=>x.slot!==i||!Number.isSafeInteger(x.bytes)||x.bytes<1||x.bytes>2*1024*1024||!/^[a-f0-9]{64}$/.test(x.sha256)||!['provider','upload'].includes(x.origin))))throw Error('Invalid sources');
 if(['ready','partial'].includes(r.status)&&!r.images.length)throw Error('Missing images');if(r.choice!==null&&!r.images.some(i=>i.slot===r.choice))throw Error('Invalid choice');if(r.error!==undefined&&(typeof r.error!=='string'||r.error.length>200))throw Error('Invalid error');
 }
 if(sum!==s.usedUnits)throw Error('Invalid budget ledger');
 for(const style of s.styles)if(!['styles','v41'].includes(style.family)||!/^[a-f0-9]{64}$/.test(style.hash)||!uuid(style.id))throw Error('Invalid style');return s;
 }
 async function load(){if(!enabled)throw fail(503,'试画间还没启用，请先配置 Recraft Token 和启用开关。');if(!loading)loading=(async()=>{try{const bytes=await readFile(file);if(bytes.length>1024*1024)throw Error('Too large');state=validate(JSON.parse(bytes));}catch(e){if(e.code!=='ENOENT')throw fail(503,'试画记录暂时读不了，原文件保留，不会自动清空预算。');state={version:1,usedUnits:0,priceMismatch:false,styles:[],rounds:[]};}
 if(state.rounds.some(r=>r.status==='preparing')){const next=structuredClone(state);for(const r of next.rounds)if(r.status==='preparing'){r.status='interrupted';r.error='上次生成被重启打断，预算预留保留，没有自动重试。';}await save(next);}})();await loading;}
 const publicRound=r=>({...structuredClone(r),input:structuredClone(r.input)});
 async function config(){if(!enabled)return {ready:false,message:'配置 Recraft Token 和试画开关后，可以真实生成 SVG。',models:SVG_MODELS,budgetUnits:SVG_BUDGET_UNITS};await load();await queue;return {ready:true,models:SVG_MODELS,budgetUnits:SVG_BUDGET_UNITS,usedUnits:state.usedUnits,remainingUnits:Math.max(0,SVG_BUDGET_UNITS-state.usedUnits),priceMismatch:state.priceMismatch,history:state.rounds.slice().reverse().map(r=>({id:r.id,name:r.input.name,model:r.input.model,status:r.status,at:r.at,choice:r.choice,accountedUnits:r.accountedUnits})),message:state.priceMismatch?'账单超过预估，已停止新调用，请先核对 Recraft。':'真实生成已启用；首次生成会验证 Recraft 配置，费用以账户账单为准。'};}
 async function get(id){await load();await queue;if(!uuid(id))throw fail(400,'试画编号不对。');const r=state.rounds.find(r=>r.id===id);if(!r)throw fail(404,'找不到这一轮试画。');return publicRound(r);}
 async function generate(raw){
 const {data,ref}=request(raw);await load();const model=SVG_MODELS[data.model];
 const reserved=await serial(async()=>{const old=state.rounds.find(r=>r.id===raw.requestId);if(old){if(JSON.stringify(old.input)!==JSON.stringify(data))throw fail(409,'同一试画编号的资料变了，请先核对原记录。');return {duplicate:publicRound(old)};}
 if(busy)throw fail(429,'有一轮图案正在画，先等这一轮完成。');if(state.priceMismatch)throw fail(409,'上次账单与预估不一致，已停止新调用，请先核对 Recraft 账单。');if(state.rounds.length>=60)throw fail(409,'试画记录已到上限，请先导出和整理。');
 const style=ref&&state.styles.find(s=>s.hash===ref.hash&&s.family===model.family),units=model.units*2+(ref&&!style?5:0);
 if(state.usedUnits+units>SVG_BUDGET_UNITS)throw fail(429,'这轮会超过本次 $5 的页面预算，已停止生成。');
 const next=structuredClone(state),round={id:raw.requestId,input:data,at:new Date(now()).toISOString(),status:'preparing',reservedUnits:units,accountedUnits:units,reportedUnits:null,images:[],choice:null};next.usedUnits+=units;next.rounds.push(round);await save(next);busy=true;return {round,style};});
 if(reserved.duplicate)return reserved.duplicate;
 let output=[],sources=[],failure=null,reported=null,styleId=null,stage='provider';const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
 try{
 const body={model:model.model,prompt:`${data.name}. ${data.prompt}\nOne isolated object, consistent proportions, no text labels, genuine editable SVG paths.`,n:2,size:'1:1',response_format:'b64_json',style_match:data.match};
 if(reserved.style)body.style_id=reserved.style.id;else if(ref)body.style_reference_urls=[ref.data];
 const response=await fetchImpl('https://external.api.recraft.ai/v1/images/generations',{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${env.RECRAFT_API_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw fail(502,response.status===401||response.status===403?'Recraft 鉴权或权限未通过，预算预留保留。':response.status===402?'Recraft API 余额不足，请核对充值的是 API units。':'Recraft 暂时未完成生成，未自动重试，预算预留保留。');}
 const result=await jsonResponse(response,6500000);if(Number.isSafeInteger(result.credits)&&result.credits>=0&&result.credits<=1000000)reported=result.credits;
 if(uuid(result.style_id))styleId=result.style_id;
 stage='response';if(!Array.isArray(result.data)||result.data.length<1||result.data.length>2)throw Error('Invalid result');
 // Quarantine every decoded original before checking either SVG. Never serve these files.
 for(const [slot,entry] of result.data.entries()){
 stage='decode';const decoded=decode(entry?.b64_json);
 stage='source-storage';await atomic(join(folder,reserved.round.id+'-'+slot+'.source.svg'),decoded);
 sources.push({slot,bytes:decoded.length,sha256:hash(decoded),origin:'provider'});
 }
 await serial(async()=>{const next=structuredClone(state);next.rounds.find(r=>r.id===reserved.round.id).sources=sources;await save(next);});
 for(const source of sources){stage='validation';const bytes=await readFile(join(folder,reserved.round.id+'-'+source.slot+'.source.svg'));const clean=safeSvg(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 stage='image-storage';await atomic(join(folder,reserved.round.id+'-'+source.slot+'.svg'),clean);output.push({slot:source.slot,bytes:Buffer.byteLength(clean),sha256:hash(clean)});}
 }catch(e){failure=e.status&&stage==='provider'?e.message:controller.signal.aborted?'等待生成超过两分钟，未自动重试；上游可能已扣费，预算预留保留。':diagnostic(stage,e);}
 return await serial(async()=>{const next=structuredClone(state),r=next.rounds.find(r=>r.id===reserved.round.id);r.images=output;r.sources=sources;r.status=failure?(r.images.length?'partial':'failed'):r.images.length===2?'ready':'partial';if(failure)r.error=failure;
 r.reportedUnits=reported;if(reported!==null){next.usedUnits+=reported-r.accountedUnits;r.accountedUnits=reported;if(reported>r.reservedUnits)next.priceMismatch=true;}
 if(styleId&&ref&&!next.styles.some(s=>s.hash===ref.hash&&s.family===model.family))next.styles.push({hash:ref.hash,family:model.family,id:styleId});await save(next);return publicRound(r);});
 }finally{clearTimeout(timer);busy=false;}
 }
 // This operation only reads/imports files and runs the local checker. It never calls Recraft.
 async function recover(raw={}){
 await load();if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['id','files'].includes(k))||!uuid(raw.id)||raw.files!==undefined&&(!Array.isArray(raw.files)||raw.files.length<1||raw.files.length>2))throw fail(400,'请选择原试画记录和最多两份 SVG 原文件。');
 const uploads=raw.files?.map(decode);
 return serial(async()=>{
 if(busy)throw fail(409,'请等正在生成的图案保存完成。');
 const next=structuredClone(state),r=next.rounds.find(r=>r.id===raw.id);if(!r)throw fail(404,'找不到这一轮试画。');
 if(r.status==='preparing')throw fail(409,'这一轮还在生成。');
 if(uploads&&(r.images.length||r.sources?.length))throw fail(409,'这一轮已有保存文件，请直接重新检查。');
 if(!uploads&&!r.sources?.length)throw fail(409,'旧版未保留原文件。请从 Recraft 下载原 SVG 后导入；不会重新生成或扣费。');
 if(uploads){r.sources=[];for(const [slot,bytes] of uploads.entries()){await atomic(join(folder,r.id+'-'+slot+'.source.svg'),bytes);r.sources.push({slot,bytes:bytes.length,sha256:hash(bytes),origin:'upload'});}await save(next);}
 let failure=null;for(const source of r.sources){let stage='source-read';try{
 const bytes=await readFile(join(folder,r.id+'-'+source.slot+'.source.svg'));if(bytes.length!==source.bytes||hash(bytes)!==source.sha256)throw Error('Hash mismatch');
 stage='validation';const clean=safeSvg(new TextDecoder('utf-8',{fatal:true}).decode(bytes));stage='image-storage';await atomic(join(folder,r.id+'-'+source.slot+'.svg'),clean);
 r.images=r.images.filter(x=>x.slot!==source.slot);r.images.push({slot:source.slot,bytes:Buffer.byteLength(clean),sha256:hash(clean)});
 }catch(e){failure=diagnostic(stage,e);}}
 r.images.sort((a,b)=>a.slot-b.slot);r.status=r.images.length===2?'ready':r.images.length?'partial':'failed';if(failure)r.error=failure;else delete r.error;
 if(r.choice!==null&&!r.images.some(x=>x.slot===r.choice))r.choice=null;
 await save(next);return publicRound(r);
 });
 }
 async function choose({id,slot}={}){await load();if(!uuid(id)||!Number.isInteger(slot)||slot<0||slot>1)throw fail(400,'请选择一张已完成的图。');return serial(async()=>{const next=structuredClone(state),r=next.rounds.find(r=>r.id===id);if(!r||!['ready','partial'].includes(r.status)||!r.images.some(i=>i.slot===slot))throw fail(409,'这张图还没有保存好。');r.choice=slot;await save(next);return publicRound(r);});}
 async function image(id,slot){const r=await get(id),index=Number(slot);if(!Number.isInteger(index)||!r.images.some(i=>i.slot===index))throw fail(404,'找不到这张图。');const data=await readFile(join(folder,id+'-'+index+'.svg'));if(hash(data)!==r.images.find(i=>i.slot===index).sha256)throw fail(503,'图案文件校验不一致，请保留文件检查。');return data;}
 return {config,get,generate,recover,choose,image,exportState:async()=>{await load();await queue;return structuredClone(state);}};
}


import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {TASTE_SYSTEM_PROMPT,TASTE_PROMPT_VERSION,validateDish} from './taste-lab.mjs';
const fail=(status,message)=>Object.assign(new Error(message),{status}),clone=structuredClone;
const uuid=v=>typeof v==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const str=(maxLength=200)=>({type:'string',maxLength}),id={type:'string',format:'uuid'};
const recipeFields={name:str(60),ingredients:str(300),seasoning:str(200),method:str(200)};
const selector={id,name:str(60)},paging={offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:30}},dates={from:str(10),to:str(10)};
export const TABLE_INSTRUCTIONS='table_inspect 只看当前桌面及能否收桌，不查历史。table_history 默认最近30天菜名和ID；table_recipe 按ID或唯一菜名读做法；table_comments 单独查留言。table_taste 读已存味道并标记尝过。table_serve 生成新体验，table_serve_again 按ID或唯一菜名再次上桌，experience=reuse 沿用原文不调用模型，new 可带 changes 后生成。重名先选候选ID。生成可能计费，同一写操作重试沿用 requestId 和资料。收桌前查 revision，只归档不删旧记录。餐桌不扣冰箱库存。';
export const TABLE_TOOLS=[
 {name:'table_inspect',description:'只看当前桌面：是否有吃的、菜品ID/状态/是否尝过、能否收桌及revision。不返回历史、体验正文或留言。',inputSchema:schema({})},
 {name:'table_history',description:'查菜品历史，默认最近30天、前10条。每项只有菜名和ID；query 按菜名搜索，from/to 用 YYYY-MM-DD，offset/limit 分页。不调模型。',inputSchema:schema({query:str(80),...dates,...paging})},
 {name:'table_recipe',description:'按id或唯一name读取菜品资料，不含体验或留言。二选一；重名返回候选ID，选定后再查。明确ID/菜名可查更早的菜。',inputSchema:schema(selector)},
 {name:'table_comments',description:'单独查留言。可按菜品id、留言关键词query筛选，默认最近30天、前10条；明确id且未填日期时查该菜全部日期，仍分页。',inputSchema:schema({id,query:str(80),...dates,...paging})},
 {name:'table_serve',description:'端新菜并生成体验，可能计费。requestId 用新UUID，重试沿用原编号/资料。返回简短结果，用 table_taste 读味道。',inputSchema:schema({requestId:id,...recipeFields},['requestId','name','ingredients','seasoning'])},
 {name:'table_serve_again',description:'按id或唯一name再次上桌。reuse 沿用旧体验、不调用模型/不占生成次数；new 可传 changes 改资料后生成。保留原菜并关联新记录。重试沿用 requestId。',inputSchema:schema({requestId:id,...selector,experience:{type:'string',enum:['reuse','new']},changes:schema(recipeFields)},['requestId','experience'])},
 {name:'table_taste',description:'按菜品ID读菜名和已存体验，标记尝过。不含留言，不调模型。',inputSchema:schema({id},['id'])},
 {name:'table_comment',description:'给菜品留感受，返回简短确认。重试沿用 requestId 与文字。',inputSchema:schema({id,requestId:id,text:str(600)},['id','requestId','text'])},
 {name:'table_clear',description:'收桌归档，保留所有原记录。先 table_inspect 取得 expectedRevision；有菜准备中时不能收。',inputSchema:schema({expectedRevision:{type:'integer',minimum:0}},['expectedRevision'])}
];
const normalized=s=>s.normalize('NFKC').toLocaleLowerCase().trim();
const localDay=time=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00Z'))||new Date(v+'T00:00Z').toISOString().slice(0,10)!==v)throw fail(400,'日期格式不对，写成 YYYY-MM-DD。');return v;}
function filters(args,now,allDates=false){const offset=args.offset??0,limit=args.limit??10,query=args.query??'';if(!Number.isSafeInteger(offset)||offset<0||offset>10000||!Number.isInteger(limit)||limit<1||limit>30||typeof query!=='string'||query.length>80)throw fail(400,'查询条件不对。');const to=args.to===undefined?localDay(now):date(args.to),from=args.from===undefined?new Date(Date.parse(to+'T00:00Z')-29*86400000).toISOString().slice(0,10):date(args.from);if(from>to)throw fail(400,'开始日期要在结束日期之前。');return {offset,limit,words:normalized(query).split(/\s+/).filter(Boolean),matchDate:at=>allDates&&args.from===undefined&&args.to===undefined||localDay(at)>=from&&localDay(at)<=to};}
function page(rows,{offset,limit}){return {items:rows.slice(offset,offset+limit),total:rows.length,offset,hasMore:offset+limit<rows.length};}
export function createDiningTable({env=process.env,fetchImpl=fetch,now=()=>Date.now(),timeoutMs=25000,writer}={}){
 const limit=Number(env.FRIDGE_TABLE_DAILY_CALLS??12),directory=env.FRIDGE_DATA_DIR,enabled=env.FRIDGE_TABLE_ENABLED==='true';
 const available=enabled&&!!directory&&Number.isInteger(limit)&&limit>=1&&limit<=60,ready=available&&!!(writer||env.TASTE_DEEPSEEK_API_KEY),file=directory&&join(directory,'dining-table.json');
 let state=null,loading,queue=Promise.resolve(),busy=false;
 const stamp=()=>new Date(now()).toISOString(),day=()=>stamp().slice(0,10),serial=fn=>{const job=queue.then(fn);queue=job.catch(()=>{});return job;};
 async function save(next){await mkdir(directory,{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';try{const encoded=JSON.stringify(next);if(Buffer.byteLength(encoded)>3*1024*1024)throw fail(409,'餐桌记录已满，请先导出保存。');await writeFile(temp,encoded,{mode:0o600});await rename(temp,file);}finally{await unlink(temp).catch(()=>{});}state=next;}
 function validate(s){
  if(!s||s.version!==1||!Number.isSafeInteger(s.revision)||s.revision<0||!/^\d{4}-\d{2}-\d{2}$/.test(s.day)||!Number.isInteger(s.calls)||s.calls<0||!Array.isArray(s.meals)||s.meals.length>100)throw Error('Invalid table');
  const ids=new Set(),requests=new Set(),dishIds=new Set();let total=0,open=0;
  for(const m of s.meals){
   if(!uuid(m.id)||ids.has(m.id)||!['open','archived'].includes(m.status)||!Number.isFinite(Date.parse(m.at))||!Array.isArray(m.dishes)||m.dishes.length>12)throw Error('Invalid meal');ids.add(m.id);if(m.status==='open')open++;
   for(const d of m.dishes){
    validateDish({requestId:d.id,...d.input});if(requests.has(d.id)||!['preparing','ready','failed','interrupted'].includes(d.status)||!['human','agent'].includes(d.actor)||!Number.isFinite(Date.parse(d.at)))throw Error('Invalid dish');requests.add(d.id);dishIds.add(d.id);total++;
    if(d.status==='ready'&&(typeof d.text!=='string'||!d.text.trim()||d.text.length>2400))throw Error('Invalid sensory text');
    if(d.sourceDishId!==undefined&&(!uuid(d.sourceDishId)||d.sourceDishId===d.id||!['reuse','new'].includes(d.experience)||!/^[a-f0-9]{64}$/.test(d.requestHash)))throw Error('Invalid source');
    if(!Array.isArray(d.tastedBy)||d.tastedBy.some(a=>!['human','agent'].includes(a))||!Array.isArray(d.comments)||d.comments.length>30)throw Error('Invalid dish history');
    for(const c of d.comments)if(!uuid(c.id)||requests.has(c.id)||!['human','agent'].includes(c.actor)||typeof c.text!=='string'||!c.text.trim()||c.text.length>600||!Number.isFinite(Date.parse(c.at)))throw Error('Invalid comment');else requests.add(c.id);
   }
  }
  for(const m of s.meals)for(const d of m.dishes)if(d.sourceDishId&&!dishIds.has(d.sourceDishId))throw Error('Missing source');
  if(open>1||total>200)throw Error('Invalid table bounds');return s;
 }
 async function load(){if(!available)throw fail(503,'餐桌还没启用，请先配置餐桌开关和持久目录。');if(!loading)loading=(async()=>{try{const raw=await readFile(file);if(raw.length>3*1024*1024)throw Error('Too large');state=validate(JSON.parse(raw));}catch(e){if(e.code!=='ENOENT')throw fail(503,'餐桌记录暂时读不了，原文件已保留，不会自动清空。');state={version:1,revision:0,day:day(),calls:0,meals:[]};}if(state.meals.some(m=>m.dishes.some(d=>d.status==='preparing'))){const next=clone(state);for(const m of next.meals)for(const d of m.dishes)if(d.status==='preparing')d.status='interrupted';next.revision++;await save(next);}})();await loading;}
 const allDishes=()=>state.meals.flatMap(meal=>meal.dishes.map(dish=>({meal,dish})));
 function find(s,id){for(const meal of s.meals){const dish=meal.dishes.find(d=>d.id===id);if(dish)return {meal,dish};}throw fail(404,'找不到这道菜。先看看餐桌？');}
 function checkArgs(name,args){const tool=TABLE_TOOLS.find(t=>t.name===name);if(!tool||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k))||tool.inputSchema.required.some(k=>!Object.hasOwn(args,k)))throw fail(400,'餐桌字段不对，请按工具说明填写。');}
 const quota=()=>({usedCalls:state.day===day()?state.calls:0,dailyLimit:limit});
 // Retained for internal compatibility and backups. MCP and the webpage have separate projections below.
 async function inspect(mealId){await load();await queue;const meal=mealId?state.meals.find(m=>m.id===mealId):state.meals.find(m=>m.status==='open');if(mealId&&!meal)throw fail(404,'找不到这顿饭。');return {revision:state.revision,meal:meal?clone(meal):null,journal:state.meals.slice().reverse().map(m=>({id:m.id,at:m.at,status:m.status,dishes:m.dishes.map(d=>({id:d.id,at:d.at,name:d.input.name,status:d.status}))})),history:state.meals.filter(m=>m.status==='archived').map(m=>({id:m.id,at:m.at,closedAt:m.closedAt,names:m.dishes.map(d=>d.input.name)})).reverse(),...quota()};}
 async function webState({mealId,dishId}={}){await load();await queue;let meal;if(dishId){if(!uuid(dishId))throw fail(400,'菜品 ID 不对。');const found=find(state,dishId);meal={...found.meal,dishes:[found.dish]};}else{if(mealId&&!uuid(mealId))throw fail(400,'餐次 ID 不对。');meal=mealId?state.meals.find(m=>m.id===mealId):state.meals.find(m=>m.status==='open');if(mealId&&!meal)throw fail(404,'找不到这顿饭。');}return {revision:state.revision,meal:meal?clone(meal):null,...quota()};}
 async function current(){await load();await queue;const meal=state.meals.find(m=>m.status==='open'),dishes=meal?.dishes||[];return {revision:state.revision,hasFood:dishes.some(d=>d.status==='ready'),canClear:!!dishes.length&&!dishes.some(d=>d.status==='preparing'),dishes:dishes.map(d=>({id:d.id,name:d.input.name,status:d.status,tastedBy:clone(d.tastedBy)}))};}
 async function history(args={}){checkArgs('table_history',args);const f=filters(args,now());await load();await queue;const rows=allDishes().filter(({dish:d})=>d.status==='ready'&&f.matchDate(d.at)&&f.words.every(w=>normalized(d.input.name).includes(w))).reverse().sort((a,b)=>b.dish.at.localeCompare(a.dish.at)).map(({dish:d})=>({id:d.id,name:d.input.name}));return page(rows,f);}
 function validateSelector(args){if((args.id!==undefined)===(args.name!==undefined)||args.id!==undefined&&!uuid(args.id)||args.name!==undefined&&(typeof args.name!=='string'||!args.name.trim()||args.name.length>60))throw fail(400,'请选择一个菜品 ID 或菜名。');}
 function resolve(args){const matches=args.id?[find(state,args.id)]:allDishes().filter(({dish})=>normalized(dish.input.name)===normalized(args.name));if(!matches.length)throw fail(404,'没找到这道菜。');if(matches.length>1)return {status:'choose',items:matches.slice().reverse().slice(0,10).map(({dish:d})=>({id:d.id,name:d.input.name})),hasMore:matches.length>10};return matches[0];}
 async function recipe(args){validateSelector(args);await load();await queue;const found=resolve(args);if(found.status==='choose')return found;const d=found.dish;return {id:d.id,...clone(d.input),...(d.sourceDishId?{sourceDishId:d.sourceDishId}:{})};}
 async function comments(args={}){checkArgs('table_comments',args);if(args.id!==undefined&&!uuid(args.id))throw fail(400,'菜品 ID 不对。');const f=filters(args,now(),!!args.id);await load();await queue;if(args.id)find(state,args.id);const rows=allDishes().filter(({dish})=>!args.id||dish.id===args.id).flatMap(({dish:d})=>d.comments.filter(c=>f.matchDate(c.at)&&f.words.every(w=>normalized(c.text).includes(w))).map(c=>({id:c.id,dishId:d.id,name:d.input.name,actor:c.actor,text:c.text,at:c.at}))).reverse().sort((a,b)=>b.at.localeCompare(a.at));return page(rows,f);}
 async function generate(input){
  if(writer)return writer(input);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl('https://api.deepseek.com/chat/completions',{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${env.TASTE_DEEPSEEK_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:'deepseek-flash',messages:[{role:'system',content:TASTE_SYSTEM_PROMPT},{role:'user',content:JSON.stringify(input)}],temperature:.8,max_tokens:384,stream:false,thinking:{type:'disabled'}}),signal:controller.signal});
   if(!response.ok){await response.body?.cancel().catch(()=>{});throw fail(502,[401,403].includes(response.status)?"DeepSeek 鉴权没过，检查 Render 配置。":response.status===429?"DeepSeek 限流或额度不够，没有自动重试。":"这道菜没做好，没有自动重试。");}
   const reader=response.body?.getReader();if(!reader)throw Error('Empty');let bytes=0,chunks=[];
   try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>100000)throw Error('Too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
   const data=JSON.parse(Buffer.concat(chunks).toString()),choice=data.choices?.[0],text=choice?.message?.content;
   if(choice?.finish_reason!=='stop'||typeof text!=='string'||!text.trim()||text.length>2400)throw Error('Incomplete');return text.trim();
  }catch(e){if(e.status)throw e;throw fail(502,controller.signal.aborted?"等了超过 25 秒，停了。上游可能已经扣费。":"这道菜没做好，没有自动重试。");}finally{clearTimeout(timer);}
 }
 const ack=d=>({id:d.id,status:d.status,actor:d.actor,...(d.sourceDishId?{sourceDishId:d.sourceDishId}:{}),...(d.error?{error:d.error}:{})});
 async function serve(args,actor,again=false){
  let input,hash;
  if(again){validateSelector(args);if(!uuid(args.requestId)||!['reuse','new'].includes(args.experience)||args.experience==='reuse'&&args.changes!==undefined)throw fail(400,'请选择旧体验或新体验，并保留上菜编号。');const changes=args.changes??{};if(!changes||typeof changes!=='object'||Array.isArray(changes)||Object.keys(changes).some(k=>!Object.hasOwn(recipeFields,k)))throw fail(400,'菜品资料不对。');const normalizedChanges={};for(const key of Object.keys(recipeFields))if(Object.hasOwn(changes,key)){if(typeof changes[key]!=='string'||changes[key].length>recipeFields[key].maxLength)throw fail(400,'菜品资料太长或格式不对。');normalizedChanges[key]=changes[key].trim();}hash=createHash('sha256').update(JSON.stringify({id:args.id??null,name:args.name===undefined?null:normalized(args.name),experience:args.experience,changes:normalizedChanges})).digest('hex');args={...args,changes:normalizedChanges};}
  else input=validateDish(args).dish;
  await load();const reservation=await serial(async()=>{
   for(const m of state.meals)for(const d of m.dishes){if(d.id===args.requestId){if(again?d.requestHash!==hash:!!d.sourceDishId||JSON.stringify(d.input)!==JSON.stringify(input))throw fail(409,'这个上菜编号的资料变了，用新编号。');return {duplicate:ack(d)};}if(d.comments.some(c=>c.id===args.requestId))throw fail(409,'这个编号已用于留言。');}
   let source;if(again){const found=resolve(args);if(found.status==='choose')return {choice:found};source=found.dish;input=validateDish({requestId:args.requestId,...source.input,...args.changes}).dish;if(args.experience==='reuse'&&source.status!=='ready')throw fail(409,'原菜还没有完整的品尝文字。');}
   const generating=!again||args.experience==='new';if(generating&&!ready)throw fail(503,'生成新体验还需要 DeepSeek 配置。');if(generating&&busy)throw fail(429,'有菜在准备，等一下。');
   const next=clone(state);if(generating&&next.day!==day()){next.day=day();next.calls=0;}if(generating&&next.calls>=limit)throw fail(429,'今天的次数用完了。已有的菜还能尝。');
   if(next.meals.reduce((n,m)=>n+m.dishes.length,0)>=200)throw fail(409,'已经存了 200 道菜，先导出记录。');let meal=next.meals.find(m=>m.status==='open');if(!meal){if(next.meals.length>=100)throw fail(409,'已经存了 100 顿饭，先导出。');meal={id:randomUUID(),at:stamp(),status:'open',dishes:[]};next.meals.push(meal);}if(meal.dishes.length>=12)throw fail(409,'这桌已经 12 道了，先收桌。');
   const dish={id:args.requestId,input,actor,at:stamp(),status:generating?'preparing':'ready',promptVersion:generating?TASTE_PROMPT_VERSION:source.promptVersion,tastedBy:[],comments:[],...(again?{sourceDishId:source.id,experience:args.experience,requestHash:hash}:{}),...(!generating?{text:source.text}:{})};meal.dishes.push(dish);if(generating)next.calls++;next.revision++;await save(next);if(generating)busy=true;return {id:dish.id,generating,result:ack(dish)};
  });
  if(reservation.duplicate)return reservation.duplicate;if(reservation.choice)return reservation.choice;if(!reservation.generating)return reservation.result;
  try{let text,error;try{text=await generate(input);if(typeof text!=='string'||!text.trim()||text.length>2400)throw fail(502,'品尝文字不完整，没有自动重试。');}catch(e){error=e.status?e.message:'这道菜没做好，没有自动重试。';}return await serial(async()=>{const next=clone(state),{dish}=find(next,args.requestId);dish.status=error?'failed':'ready';if(error)dish.error=error;else dish.text=text;next.revision++;await save(next);return ack(dish);});}finally{busy=false;}
 }
 async function perform(name,args={},actor='agent'){
  checkArgs(name,args);actor=actor==='human'?'human':'agent';
  if(name==='table_inspect')return current();if(name==='table_history')return history(args);if(name==='table_recipe')return recipe(args);if(name==='table_comments')return comments(args);
  if(name==='table_serve'||name==='table_serve_again')return serve(args,actor,name==='table_serve_again');await load();return serial(async()=>{
   const next=clone(state);let result;
   if(name==='table_clear'){if(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision!==state.revision)throw fail(409,'餐桌有变化，重新看看再收桌。');const meal=next.meals.find(m=>m.status==='open');if(!meal)return {ok:true,message:'桌子已经收好了。'};if(meal.dishes.some(d=>d.status==='preparing'))throw fail(409,'还有菜在准备，稍等一下再收桌。');meal.status='archived';meal.closedAt=stamp();result={ok:true,mealId:meal.id,message:'这顿饭留在记录里了。'};}
   else{if(!uuid(args.id))throw fail(400,'菜品 ID 不对。');const {dish}=find(next,args.id);
    if(name==='table_taste'){if(dish.status!=='ready')throw fail(409,'这道菜还没有完整的品尝体验。');result={id:dish.id,name:dish.input.name,text:dish.text};if(dish.tastedBy.includes(actor))return result;dish.tastedBy.push(actor);}
    else{if(!uuid(args.requestId)||typeof args.text!=='string'||!args.text.trim()||args.text.length>600)throw fail(400,'请写 600 字以内的留言，并提供有效编号。');for(const m of next.meals)for(const d of m.dishes){if(d.id===args.requestId)throw fail(409,'这个编号已用于上菜。');const old=d.comments.find(c=>c.id===args.requestId);if(old){if(d.id!==args.id||old.actor!==actor||old.text!==args.text.trim())throw fail(409,'留言编号的内容变了。');return {id:dish.id,commentId:old.id,saved:true};}}if(dish.comments.length>=30)throw fail(409,'这道菜已留了 30 条感想。');dish.comments.push({id:args.requestId,actor,at:stamp(),text:args.text.trim()});result={id:dish.id,commentId:args.requestId,saved:true};}
   }next.revision++;await save(next);return result;
  });
 }
 return {perform,inspect,webState,history,comments,config:async()=>({ready:!!available,canGenerate:!!ready,message:ready?'餐桌准备好了。':available?'餐桌可以查看，生成新体验还需要 DeepSeek 配置。':'餐桌尚未启用。'}),exportState:async()=>{await load();await queue;return clone(state);}};
}

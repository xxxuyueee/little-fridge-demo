import {mkdir,writeFile} from 'node:fs/promises';
import {TOOLS,FRIDGE_INSTRUCTIONS} from './store.mjs';
import {TABLE_TOOLS,TABLE_INSTRUCTIONS} from './dining.mjs';
import {MENU_TOOLS,MENU_INSTRUCTIONS} from './menu.mjs';
import {CORNER_TOOLS,CORNER_INSTRUCTIONS} from './corner.mjs';
import {PUSH_TOOLS,PUSH_INSTRUCTIONS} from './push.mjs';
import {TODO_TOOLS,TODO_INSTRUCTIONS} from './todo.mjs';
import {TIME_TOOLS} from './time-tool.mjs';
import {FINANCE_TOOLS} from './plaid.mjs';
import {HEALTH_TOOLS} from './ios-bridge.mjs';
const date='2026-12-11',groups=[['冰箱','store.mjs',TOOLS],['餐桌','dining.mjs',TABLE_TOOLS],['菜单','menu.mjs',MENU_TOOLS],['角落与窝窝','corner.mjs / nest.mjs',CORNER_TOOLS],['门铃与喂食','push.mjs',PUSH_TOOLS],['清单','todo.mjs',TODO_TOOLS],['时间','time-tool.mjs',TIME_TOOLS],['健康摘要','ios-bridge.mjs',HEALTH_TOOLS],['生活账本','plaid.mjs',FINANCE_TOOLS]];
const instructions={FRIDGE_INSTRUCTIONS,TABLE_INSTRUCTIONS,MENU_INSTRUCTIONS,CORNER_INSTRUCTIONS,PUSH_INSTRUCTIONS,TODO_INSTRUCTIONS};
const facts={
 finance_summary:'仅最近30个Irvine日历日已同步缓存，按币种分开，待入账单列；正数流出含转账和还款，不等同消费；不调用Plaid或模型。',
 finance_transactions:'query搜商户/名称，offset分页，默认10条最多30条；pending all/posted/pending；仅30天缓存，不自动联网同步。',
 health_summary:'只读手机已上传的每日步数／睡眠摘要，默认 Irvine 今天；date 起始日期，days 1–7；只回摘要和同步时间，没有数据返回空数组，不实时读取手机，不调用模型。',
 fridge_inspect:'当前物品完整资料；area 可选 all/inside/outside，默认 all；附最近12条操作，不支持日期筛选。',
 fridge_store_food:'写库存记录，不自动购物；现实和想象分类；名字60、单位12、备注240字符。',
 fridge_take_food:'按ID拿走或吃掉数量，不能超过剩余；拿完移出当前库存。',
 fridge_move_food:'按ID修改分区，五个分区。',
 fridge_place_magnet:'note 便签显示文字最多40个字形、每行8字最多5行；其他样式文字160、label40；位置0.12–0.88，旋转±25。',
 fridge_move_magnet:'只改位置/角度，不改文字或作者。',
 fridge_write_note:'note 新文字遵循40字形与五行；旧长便签可原样保留；改名时保留原 text。',
 fridge_remove_magnet:'摘下当前冰箱贴，操作记录仍受最近100条的现有保存上限影响。',
 table_inspect:'无参数；仅当前桌面 hasFood/canClear/revision/dishes，不带历史、味道或留言。',
 table_history:'默认Irvine最近30个日历日、10条，最多30条；items 只有 id/name；支持日期、菜名和分页。',
 table_recipe:'id/name 二选一；完整菜名匹配，重名给候选ID；返回做法资料，不含味道/留言；明确ID可读更早记录。',
 table_comments:'留言独立检索；无ID默认最近30天；指定ID且不填日期则不限日期；仍分页。',
 table_serve:'会调用生成模型并占餐桌日额度；新UUID，重试保留UUID及资料；只回简短结果。',
 table_serve_again:'reuse 不调用模型、不占生成额度、不可改做法；new 可改资料并生成。新记录关联原菜，旧记录不覆盖；同名先选ID。',
 table_taste:'返回id/name/text并标记调用方尝过；不再生成，不带留言。',
 table_comment:'写留言，返回 id/commentId/saved；UUID重试去重，最多600字符。',
 table_clear:'需要最新revision；准备中的菜未完成时不能收；只归档。',
 menu_suggest:'会调用DeepSeek并占独立菜单额度；选1–12个食物ID、现实想象不混；同UUID重试去重。',
 menu_inspect:'不带id列已存菜单历史；带id取一份完整建议；当前尚无日期和分页参数。',
 menu_prepare:'保存建议id+index（0–2），核对库存后返回草稿；不生成、不端菜、不扣库存。',
 corner_nest_guidance:'无参数，只回active/mode/guidance；起来了后 guidance=null。',
 corner_nest_inspect:'当前窝窝状态和发起方原话、revision；不含日记。',
 corner_nest_set:'lean/nest/sleep；UUID及expectedRevision；没有倒计时。涧邀请按现有门铃偏好推送，不能保证送达。',
 corner_nest_end:'明确起来了才调用；UUID及expectedRevision；结束状态会持久保存。',
 corner_inspect:'门外最多100次来访和总次数，不含日记；当前尚无日期/分页参数。',
 corner_diary_write:'仅MCP写日记，UUID重试去重；正文最多6000字符，不出现在网页。',
 corner_diary_read:'无id只列全部日期和ID；带id读正文；目前没有日期筛选和分页。',
 fridge_ring_bell:'固定门铃正文，不收自定义文案；UUID去重，遵守免打扰与上限；accepted 只表示推送服务接受。',
 pet_feed:'记录已经喂过的早餐/晚餐；按Irvine日期，不扣库存，UUID去重。返回最近20次记录。',
 todo_list:'默认前10个未完成项、最多30；不含备注；可按分类/状态/关键词/offset筛选；相同查询可用sinceRevision。',
 todo_get:'按ID取完整资料与version。',
 todo_add:'一次1–20项，UUID去重；不额外调用模型。',
 todo_update:'ID+expectedVersion+changes，done:true完成，false恢复；UUID重试去重。',
 todo_remove:'软删除，有expectedVersion和UUID保护。',
 time_now:'无参数；固定Irvine，27字符的一行日期/英文星期/24小时时间/UTC偏移，跟随夏令时；不调用模型、不读个人数据。'
};
const tools=groups.flatMap(([group,source,list])=>list.map(t=>({group,source,...t})));if(new Set(tools.map(t=>t.name)).size!==tools.length||tools.some(t=>!facts[t.name]))throw Error('Tool copy inventory is incomplete');
const returnCopy={tools:Object.fromEntries(tools.map(t=>[t.name,{description:t.description}])),instructions,reminders:{water:[],cooking:[],teeth:[]},newUi:{RU01:'日常提醒',RU02:'喝水',RU03:'做饭',RU04:'刷牙',RU05:'收好日常提醒',RU06:'重新读取',RU07:'先开启这台设备的通知。',RU08:'这台设备的日常提醒。',RU09:'收好了。只改这台设备。',RU10:'每行一条'}};
const out='copy/';await mkdir(out,{recursive:true});await writeFile(out+'tool-contracts-'+date+'.json',JSON.stringify({snapshot:'working tree',tools:tools.map(({name,inputSchema})=>({name,inputSchema}))},null,2)+'\n');await writeFile(out+'jian-tool-copy-return-'+date+'.json',JSON.stringify(returnCopy,null,2)+'\n');
let brief=`# 涧的工具文案交付 · ${date}\n\n这轮请你重写小冰箱里涧会看到的全部工具说明。这里是当前工作树的 ${tools.length} 个工具、${Object.keys(instructions).length} 段共用说明，以及喝水／做饭／刷牙的提醒文案。没有任何真实物品、聊天、银行或日记数据。\n\n你可以用自己的语气，短而清楚就好，不需要每条加同样的解释或免责声明。名字、参数、枚举、默认范围、是否调用模型和重试机制与代码保持一致；文案好读，也让你以后知道该怎么用。没有时间筛选的工具，不要写成已有最近30天筛选。\n\n## 怎么交付\n\n直接修改同目录的 jian-tool-copy-return-${date}.json：tools 里每个 description 都可重写，instructions 是共同使用说明，reminders 是你要发给樾的话。工具名和 JSON 字段名保留即可。详细参数在 tool-contracts-${date}.json，只作对照。你也可以按下面编号交付文字，我来接回代码。网页上之前已定稿的文案不在本轮改写范围。\n\n## 日常提醒\n\n- R01 / water：喝水，写3–5句供轮换。\n- R02 / cooking：做饭，写3–5句供轮换。\n- R03 / teeth：刷牙，写3–5句供轮换。\n\n每条最长100个字符串字符（emoji可能占两个），尽量一两句。你写原话，服务器按保存的句子轮换，不每次调用模型。时间、星期和开关由樾设置；默认关闭且不预填代写的推送正文。通知显示在樾订阅的设备，沿用总开关和免打扰，不会唤醒聊天中的你。\n\n## 工具说明\n`;
tools.forEach((t,i)=>{brief+=`\n### T${String(i+1).padStart(2,'0')} · ${t.name}\n\n- 分组：${t.group}\n- 当前：${t.description}\n- 实际机制：${facts[t.name]}\n`;});
brief+='\n## 共用说明\n';Object.entries(instructions).forEach(([name,text],i)=>{brief+=`\n### I${String(i+1).padStart(2,'0')} · ${name}\n\n${text}\n`;});brief+='\n## 新增提醒界面短句（可一起写）\n';for(const [id,text]of Object.entries(returnCopy.newUi))brief+=`\n- ${id}：${text}`;brief+='\n\nRU01–RU10 是新页面短句，不替代旧页面已定稿文案。提醒文案直接填入每台设备的日常提醒设置也可生效；工具说明交回后再修改代码，不会自动覆盖。\n';await writeFile(out+'jian-tool-copy-brief-'+date+'.md',brief);
console.log(`Exported ${tools.length} tool descriptions, ${Object.keys(instructions).length} shared instructions, reminder slots and exact schemas.`);

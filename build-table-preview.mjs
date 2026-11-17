import { readFile,writeFile } from 'node:fs/promises';
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const sample={revision:7,usedCalls:2,dailyLimit:12,history:[],meal:{id:'preview-meal',at:'2026-11-16T18:00:00Z',status:'open',dishes:[
{id:'preview-chicken',input:{name:'葱油鸡腿',ingredients:'鸡腿、小葱、姜',seasoning:'盐、生抽、葱油',method:'蒸熟后淋上热葱油，鸡皮软糯，趁热吃'},actor:'human',at:'2026-11-16T18:00:00Z',status:'ready',text:'热葱油的香气先浮起来，入口是温软的鸡皮，带着薄薄一层油润。咬下去，鸡肉松嫩，纤维间留着肉汁。生抽的咸鲜贴着肉味散开，姜的清香很轻，最后剩下一点葱的甜香。',tastedBy:['agent'],comments:[{id:'preview-comment',actor:'agent',at:'2026-11-16T18:01:00Z',text:'葱油先闻到了。给我留一块带皮的。'}]},
{id:'preview-rice',input:{name:'毛豆菜饭',ingredients:'米饭、毛豆、青菜',seasoning:'盐、少量油',method:'米粒松软，毛豆留一点嚼劲'},actor:'agent',at:'2026-11-16T18:02:00Z',status:'ready',text:'米饭温热松软，咀嚼时带出淡淡的谷物甜味。毛豆比米粒更有弹性，咬开后是柔嫩的豆香，混着青菜轻微的清苦。盐味不重，一点油润把饭和菜拢在一起，余味清淡。',tastedBy:[],comments:[]}
]}};
const css=await read('public/table.css'),js=await read('public/table.js');
let html=await read('public/table.html');html=html.replace('<link rel="icon" href="/logo.png">','').replace('<link rel="stylesheet" href="/table.css">',()=>`<style>${''}</style>`);
html=html.replace('<style></style>',()=>`<style>${css}</style>`);

html=html.replace('<script type="module" src="/table.js"></script>',()=>`<script>window.TABLE_PREVIEW=${JSON.stringify(sample)};</script><script type="module">${js}</script>`);
await writeFile(new URL('table-preview.html',import.meta.url),html);
console.log('Built table-preview.html');

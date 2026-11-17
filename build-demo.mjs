// Build a self-contained, in-memory demo from the same UI and store logic.
// It contains no real data, server credentials or connection to a deployed fridge.
import { readFile, writeFile } from 'node:fs/promises';
const navigationCss=await readFile(new URL('public/navigation.css',import.meta.url),'utf8');
const read=file=>readFile(new URL(file,import.meta.url),'utf8');
const [html,css,icons,app,store,policy]=await Promise.all(['public/index.html','public/style.css','public/icons.js','public/app.js','store.mjs','public/note-policy.js'].map(read));
const cleanStore=store.replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
const cleanIcons=icons.replace(/^export /gm,'');
const cleanApp=app.replace(/^import .*;\n/gm,'');
const script=`
${policy.replace(/^export /gm,'')}
const previewStore=await(async()=>{
 const randomUUID=()=>crypto.randomUUID();
 ${cleanStore}
 return createStore({demo:true});
})();
globalThis.fetch=async(path,options={})=>{
 try{
  let result;
  if(path==='/api/state')result={...previewStore.snapshot(),demo:true,preview:true};
  else if(path==='/api/action'){const body=JSON.parse(options.body);result=await previewStore.perform(body.tool,body.args,'human');}
  else if(path==='/api/note-author'){const body=JSON.parse(options.body);result=await previewStore.setNoteAuthor(body.id,body.author,body.expectedRevision);}
  else throw new Error('这只是体验版，不连接正式服务');
  return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});
 }catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,headers:{'Content-Type':'application/json'}});}
};
${cleanIcons}
${cleanApp}
`;
let output=html.replace('<script type="module" src="/backup-ui.js"></script>','').replace('<link rel="stylesheet" href="/style.css">',`<style>${css}</style>`).replace('<script type="module" src="/app.js"></script>',`<script type="module">${script.replace(/<\/script/gi,'<\\/script')}</script>`).replace('href="/" aria-label="我们的小冰箱首页"','href="#" aria-label="我们的小冰箱首页"');
// The standalone fridge demo has no server-side taste lab.
output=output.replace('<a href="/taste-lab/">餐桌试吃 ↗</a>','');
// An original logo is optional; never leave broken image placeholders in the offline demo.
try {
 const logo=await readFile(new URL('public/logo.png',import.meta.url));
 output=output.replaceAll('/logo.png',`data:image/png;base64,${logo.toString('base64')}`);
} catch(error) {
 if(error.code!=='ENOENT')throw error;
 output=output.replace(/<img[^>]*data-brand-logo[^>]*>/g,'').replace(/<link[^>]*(?:rel="icon"|rel="apple-touch-icon")[^>]*>/g,'');
}
// Embed the same two local handwriting fonts for a genuinely standalone preview.
for(const name of ['yue-hand-v1.woff2','jian-hand-v1.woff2']) {
  const font=await readFile(new URL(`public/fonts/${name}`,import.meta.url));
  output=output.replaceAll(`/fonts/${name}`,`data:font/woff2;base64,${font.toString('base64')}`);
}
await writeFile(new URL('fridge-demo.html',import.meta.url),output.replace('<link rel="stylesheet" href="/navigation.css">',()=>'<style>'+navigationCss+'</style>'));
console.log('Built fridge-demo.html. Demo changes live only until the page is reloaded.');

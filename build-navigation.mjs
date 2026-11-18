import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {renderHouseNav,renderHouseHeader,navIcon,NAV_ICONS,FUTURE_ITEMS,NAV_ITEMS} from './navigation.mjs';
const pages={'todo.html':'todo','index.html':'fridge','table.html':'table','corner.html':'corner','notifications.html':'bell','taste-lab.html':'taste','svg-lab.html':'draw','haptics.html':'touch'};
for(const [file,key]of Object.entries(pages)){const url=new URL('public/'+file,import.meta.url);let html=await readFile(url,'utf8');html=html.replace(/<!-- house-nav:start -->[\s\S]*?<!-- house-nav:end -->/g,'');
 if(!html.includes('href="/navigation.css"'))html=html.replace('</head>','<link rel="stylesheet" href="/navigation.css"></head>');
 html=html.replace(/<header\b[^>]*>([\s\S]*?)<\/header>/,(_,inside)=>{
 const actions=inside.match(/<div class="header-right">[\s\S]*?<\/div>/)?.[0]||(inside.includes('FEEL A LITTLE')?'<span class="house-header-caption">FEEL A LITTLE</span>':'');
 return renderHouseHeader(key,actions)+renderHouseNav(key);
 });
 // Give every page the same viewport-wide header, including pages whose original header lived inside main.
 if(/<body>\s*<main>\s*<header/.test(html)){
 html=html.replace(/(<body>)\s*<main>\s*/, '$1');
 html=html.replace('<!-- house-nav:end -->','<!-- house-nav:end --><main>');
 }
 if(file==='index.html')html=html.replace(/<footer>[\s\S]*?<\/footer>/,part=>part.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/g,'').replace(/<a href="\/(?:notifications|corner|taste-lab|svg-lab)\/">[^<]*<\/a>/g,'').replace(/ · /g,''));
 await writeFile(url,html);
}
const css=await readFile(new URL('public/navigation.css',import.meta.url),'utf8');
const gallery=[...NAV_ITEMS.slice(0,4),...FUTURE_ITEMS,NAV_ITEMS.find(i=>i.key==='bell'),{key:'tools',label:'工具间'}].map(i=>`<div class="icon-tile">${navIcon(i.key)}<span>${i.label}</span></div>`).join('');
await mkdir(new URL('nav-icon-files/',import.meta.url),{recursive:true});
for(const key of Object.keys(NAV_ICONS))await writeFile(new URL('nav-icon-files/'+key+'.svg',import.meta.url),`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#304d42" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${NAV_ICONS[key]}</svg>`);
await writeFile(new URL('navigation-preview.html',import.meta.url),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>入口图标预览</title><style>${css}body{margin:0;background:#f5f2e9;color:#304d42;font:14px/1.8 -apple-system,'PingFang SC',sans-serif}main{max-width:980px;margin:32px auto;padding:0 20px}h1{font:normal 30px 'Songti SC',serif}.icon-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:28px 0}.icon-tile{display:flex;align-items:center;flex-direction:column;gap:14px;padding:25px 8px;background:#faf8f1;border:1px solid #d9ddcf;border-radius:18px}.icon-tile svg{width:45px;height:45px}.meta{color:#7c8677;font-size:12px}.house-nav{padding:0}@media(max-width:420px){.icon-grid{gap:8px}.icon-tile{font-size:12px;padding:20px 4px}.icon-tile svg{width:32px;height:32px}}</style><main><h1>家里的小入口。</h1><p class="meta">24 × 24 · 绿色细线 · 圆角与圆头笔触</p><div class="icon-grid">${gallery}</div><p class="meta">上方导航 · 点「工具间」展开</p>${renderHouseNav('fridge')}<p class="meta">清单已接入；相册、周期的图标已备好。</p></main></html>`);
console.log('Built shared navigation, icon SVGs and navigation-preview.html');

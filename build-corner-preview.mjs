import {readFile,writeFile} from 'node:fs/promises';
const navigationCss=await readFile(new URL('public/navigation.css',import.meta.url),'utf8');
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
let html=await read('public/corner.html');const css=await read('public/corner.css'),js=await read('public/corner.js');
const fixture=`const visits=[];window.fetch=async path=>new Response(JSON.stringify(path.includes('weather')?{available:true,stale:false,temperature:21,code:2,isDay:true,observedAt:new Date().toISOString()}:path.includes('visit')?(visits.push({at:new Date().toISOString(),heart:'🤍'}),{visits:visits.slice().reverse(),visitCount:visits.length}):{visits,visitCount:visits.length}),{headers:{'Content-Type':'application/json'}});`;
html=html.replace('<link rel="icon" href="/logo.png">','').replace('<link rel="stylesheet" href="/corner.css">',()=>'<style>'+css+'</style>').replace('<script type="module" src="/corner.js"></script>',()=>'<script>'+fixture+'</script><script type="module">'+js+'</script>').replace('一盏灯，一扇窗。路过的时候，留一点心意。','离线交互预览 · 天气为示例，🤍 刷新即重置，不连接正式冰箱。');
await writeFile(new URL('corner-preview.html',import.meta.url),html.replace('<link rel="stylesheet" href="/navigation.css">',()=>'<style>'+navigationCss+'</style>'));console.log('Built corner-preview.html');

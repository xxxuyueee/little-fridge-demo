import {readFile,writeFile} from 'node:fs/promises';
const navigationCss=await readFile(new URL('public/navigation.css',import.meta.url),'utf8');
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const [html,css,js,samples]=await Promise.all(['public/svg-lab.html','public/svg-lab.css','public/svg-lab.js','public/svg-lab-samples.js'].map(read));
const built=html.replace('<link rel="stylesheet" href="/svg-lab.css">',()=>`<style>${css}</style>`).replace('<script type="module" src="/svg-lab.js"></script>',()=>`<script>window.SVG_LAB_PREVIEW=true;</script><script type="module">${samples.replace('export const samples=','const samples=')}\n${js.replace("import {samples} from './svg-lab-samples.js';",'')}</script>`);
await writeFile(new URL('svg-lab-preview.html',import.meta.url),built.replace('<link rel="stylesheet" href="/navigation.css">',()=>'<style>'+navigationCss+'</style>'));console.log('Built svg-lab-preview.html');

// A standalone UI walkthrough. Samples are handwritten, never model benchmarks.
import { readFile,writeFile } from 'node:fs/promises';
const navigationCss=await readFile(new URL('public/navigation.css',import.meta.url),'utf8');
const [html,css,js]=await Promise.all(['taste-lab.html','taste-lab.css','taste-lab.js'].map(file=>readFile(new URL('public/'+file,import.meta.url),'utf8')));
const output=html.replace('<link rel="icon" href="/logo.png">','').replace('<link rel="stylesheet" href="/taste-lab.css">',()=>`<style>${css}</style>`).replace('<script type="module" src="/taste-lab.js"></script>',()=>`<script type="module">globalThis.TASTE_PREVIEW=true;\n${js.replace(/<\/script/gi,'<\\/script')}</script>`).replaceAll('href="/"','href="#"');
await writeFile(new URL('taste-preview.html',import.meta.url),output.replace('<link rel="stylesheet" href="/navigation.css">',()=>'<style>'+navigationCss+'</style>'));
console.log('Built taste-preview.html (handwritten sample mode; no API calls).');

import { SaxesParser } from 'saxes';
const ns='http://www.w3.org/2000/svg';
const tags=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','defs','linearGradient','radialGradient','stop','clipPath','mask','title','desc']);
const attrs=new Set(['id','viewBox','width','height','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','d','points','transform','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','fill-rule','clip-rule','opacity','fill-opacity','stroke-opacity','clip-path','mask','gradientUnits','gradientTransform','spreadMethod','offset','stop-color','stop-opacity','preserveAspectRatio','maskUnits','maskContentUnits','clipPathUnits','vector-effect']);
const paints=new Set(['fill','stroke','stop-color']);
const css=new Set(['fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','fill-rule','clip-rule','opacity','fill-opacity','stroke-opacity','clip-path','stop-color','stop-opacity']);
const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function value(name,v){
 if(v.length>1800000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw Error('Invalid SVG value');
 if(paints.has(name)&&!(/^(?:none|transparent|currentColor|[a-zA-Z]+|#[\da-fA-F]{3,8}|rgba?\([\d\s.,%+-]+\)|hsla?\([\d\s.,%+-]+\)|url\(#[\w-]+\))$/.test(v)))throw Error('Unsupported paint');
 if(['clip-path','mask'].includes(name)&&!/^url\(#[\w-]+\)$/.test(v)&&v!=='none')throw Error('External SVG reference');
 if(/url\s*\(/i.test(v)&&!/^url\(#[\w-]+\)$/.test(v))throw Error('External SVG reference');
 return escape(v);
}
export function safeSvg(source){
 if(typeof source!=='string'||Buffer.byteLength(source)>2*1024*1024||!source.trim())throw Error('Oversized SVG');
 const parser=new SaxesParser({xmlns:true}),output=[],stack=[];let count=0,root=false,ended=false;
 parser.on('doctype',()=>{throw Error('SVG DTD forbidden');});parser.on('processinginstruction',()=>{throw Error('SVG processing instructions forbidden');});parser.on('error',e=>{throw e;});
 parser.on('opentag',tag=>{
 if(++count>40000||stack.length>=48||!tags.has(tag.local)||tag.prefix||tag.uri&&tag.uri!==ns)throw Error('Unsupported SVG element');
 if(!root){if(tag.local!=='svg')throw Error('Not SVG');root=true;}if(ended)throw Error('Multiple roots');
 const a=[];if(!stack.length)a.push(`xmlns="${ns}"`);
 for(const attribute of Object.values(tag.attributes)){
 const {name,value:v}=attribute;if(name==='xmlns'){if(v!==ns)throw Error('Invalid namespace');continue;}
 if(name==='xmlns:xlink'&&v==='http://www.w3.org/1999/xlink')continue;
 if(name==='style'){
  for(const declaration of v.split(';').filter(x=>x.trim())){const at=declaration.indexOf(':'),key=declaration.slice(0,at).trim(),val=declaration.slice(at+1).trim();if(at<0||!css.has(key))throw Error('Unsupported SVG CSS');a.push(`${key}="${value(key,val)}"`);}continue;
 }
 if(attribute.prefix||!attrs.has(name))throw Error('Unsupported SVG attribute');a.push(`${name}="${value(name,v)}"`);
 }
 const unique=[...new Map(a.map(v=>[v.slice(0,v.indexOf('=')),v])).values()];output.push('<'+tag.local+(unique.length?' '+unique.join(' '):'')+'>');stack.push(tag.local);
 });
 parser.on('closetag',tag=>{if(stack.pop()!==tag.local)throw Error('Invalid SVG structure');output.push('</'+tag.local+'>');if(!stack.length)ended=true;});
 parser.on('text',text=>{if(text.trim()){if(!['title','desc'].includes(stack.at(-1))||text.length>4000)throw Error('Unsupported SVG text');output.push(escape(text));}});
 parser.on('cdata',()=>{throw Error('SVG CDATA forbidden');});parser.write(source).close();if(!root||!ended||stack.length)throw Error('Incomplete SVG');return output.join('');
}

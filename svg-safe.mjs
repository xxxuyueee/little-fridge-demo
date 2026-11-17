import { SaxesParser } from 'saxes';
const ns='http://www.w3.org/2000/svg';
const tags=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','defs','linearGradient','radialGradient','stop','clipPath','mask','title','desc','style']);
const attrs=new Set(['id','class','version','baseProfile','enable-background','viewBox','width','height','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','d','points','transform','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','fill-rule','clip-rule','opacity','fill-opacity','stroke-opacity','clip-path','mask','gradientUnits','gradientTransform','spreadMethod','offset','stop-color','stop-opacity','preserveAspectRatio','maskUnits','maskContentUnits','clipPathUnits','vector-effect','color','display','visibility']);
const paints=new Set(['fill','stroke','stop-color','color']);
const css=new Set(['fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','fill-rule','clip-rule','opacity','fill-opacity','stroke-opacity','clip-path','mask','stop-color','stop-opacity','color','display','visibility']);
// Standard static display/visibility keywords cannot load resources or execute code.
const globals=['inherit','initial','unset','revert','revert-layer'];
const displays=new Set([...globals,'none','inline','block','inline-block','contents','flow-root','list-item','inline-table','table','table-row-group','table-header-group','table-footer-group','table-row','table-column-group','table-column','table-cell','table-caption','flex','inline-flex','grid','inline-grid','run-in','compact','marker']);
const visibilities=new Set([...globals,'hidden','visible','collapse']);
const escape=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function bad(code,symbol){const error=new Error('SVG check failed');error.svgReason={code};if(typeof symbol==='string'&&/^[A-Za-z_][\w:.-]{0,60}$/.test(symbol))error.svgReason.symbol=symbol;throw error;}
function value(name,raw){
 let v=raw.trim();if(v.length>1800000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))bad('VALUE',name);
 const local=/^url\(\s*(['"]?)#([A-Za-z_][\w:.-]*)\1\s*\)$/.exec(v);if(local)v='url(#'+local[2]+')';
 if(paints.has(name)&&!(/^(?:none|transparent|currentColor|[a-zA-Z]+|#[\da-fA-F]{3,8}|rgba?\([\d\s.,%+eE/\-]+\)|hsla?\([\d\s.,%+eE/\-]+\)|url\(#[\w:.-]+\))$/.test(v)))bad('PAINT',name);
 if(['clip-path','mask'].includes(name)&&!/^url\(#[\w:.-]+\)$/.test(v)&&v!=='none')bad('REFERENCE',name);
 if(/url\s*\(/i.test(v)&&!/^url\(#[\w:.-]+\)$/.test(v))bad('REFERENCE',name);
 if(name==='display'&&!displays.has(v))bad('VALUE',name);
 if(name==='visibility'&&!visibilities.has(v))bad('VALUE',name);
 return v;
}
function declarations(source){
 const out=new Map();for(const d of source.split(';').filter(x=>x.trim())){const at=d.indexOf(':'),key=d.slice(0,at).trim(),v=d.slice(at+1).trim();if(at<0||!css.has(key))bad('STYLE',key);out.set(key,value(key,v));}return out;
}
function stylesheet(source){
 if(source.length>64000||/@|[\\]/.test(source))bad('STYLE');const clean=source.replace(/\/\*[\s\S]*?\*\//g,'');let end=0,out='';const pattern=/([^{}]+)\{([^{}]*)\}/g;let m;
 while((m=pattern.exec(clean))){if(clean.slice(end,m.index).trim())bad('STYLE');const selectors=m[1].trim().split(',').map(s=>s.trim());if(selectors.length>64||selectors.some(s=>!(/^[.#][A-Za-z_][\w.-]*$/.test(s)||tags.has(s)&&s!=='style')))bad('STYLE');const d=declarations(m[2]);out+=selectors.join(',')+'{'+[...d].map(([k,v])=>k+':'+v).join(';')+'}';end=pattern.lastIndex;}
 if(clean.slice(end).trim())bad('STYLE');return escape(out);
}
export function safeSvg(source){
 if(typeof source!=='string'||Buffer.byteLength(source)>2*1024*1024||!source.trim())bad('SIZE');
 const parser=new SaxesParser({xmlns:true}),output=[],stack=[];let count=0,root=false,ended=false,skip=0,styleText='';
 parser.on('doctype',()=>bad('DTD'));parser.on('processinginstruction',()=>bad('PROCESSING'));parser.on('error',()=>bad('XML'));
 parser.on('opentag',tag=>{
 if(++count>40000||stack.length+skip>=48)bad('LIMIT');
 if(skip){skip++;return;}
 if(tag.local==='metadata'&&root){skip=1;return;}
 if(!tags.has(tag.local)||tag.uri&&tag.uri!==ns)bad('ELEMENT',tag.local);
 if(!root){if(tag.local!=='svg')bad('ROOT');root=true;}if(ended)bad('ROOT');if(stack.at(-1)==='style')bad('STYLE');
 const attributes=new Map(),styles=[];if(!stack.length)attributes.set('xmlns',ns);
 for(const attribute of Object.values(tag.attributes)){
 const {name,value:v}=attribute;
 if(name==='xmlns'){if(v!==ns)bad('NAMESPACE');continue;}
 if(attribute.prefix==='xmlns')continue;
 if(name==='xml:space'&&['default','preserve'].includes(v))continue;
 if(tag.local==='style'&&name==='type'&&v==='text/css')continue;
 if(name==='style'){styles.push(...declarations(v));continue;}
 if(attribute.prefix||!attrs.has(name))bad('ATTRIBUTE',name);attributes.set(name,value(name,v));
 }
 for(const [key,val] of styles)attributes.set(key,val);
 output.push('<'+tag.local+(attributes.size?' '+[...attributes].map(([k,v])=>k+'="'+escape(v)+'"').join(' '):'')+'>');stack.push(tag.local);if(tag.local==='style')styleText='';
 });
 parser.on('closetag',tag=>{if(skip){skip--;return;}if(stack.pop()!==tag.local)bad('XML');if(tag.local==='style'){output.push(stylesheet(styleText));styleText='';}output.push('</'+tag.local+'>');if(!stack.length)ended=true;});
 const text=value=>{if(skip)return;if(stack.at(-1)==='style'){styleText+=value;if(styleText.length>64000)bad('STYLE');return;}if(value.trim()){if(!['title','desc'].includes(stack.at(-1))||value.length>4000)bad('TEXT');output.push(escape(value));}};
 parser.on('text',text);parser.on('cdata',text);
 try{parser.write(source).close();}catch(e){if(e.svgReason)throw e;bad('XML');}if(!root||!ended||stack.length||skip)bad('XML');return output.join('');
}

// Shared by the web editor and MCP store; persisted legacy notes keep their old limits.
const segmenter=new Intl.Segmenter('zh',{granularity:'grapheme'});
export const noteCharacters=value=>Array.from(segmenter.segment(value),part=>part.segment);
export function noteWritingError(value){
 const chars=noteCharacters(value.replace(/\r\n?/g,'\n'));
 if(chars.length>40)return '小纸条最多写 40 字（含标点、换行和 emoji）。精简一点再贴上去。';
 // Conservative shared layout budget: eight full-width glyphs per line, five lines.
 // Browser font fitting below remains the authority for the actual rendered size.
 const lines=value.replace(/\r\n?/g,'\n').split('\n').reduce((sum,line)=>sum+Math.max(1,Math.ceil(noteCharacters(line).length/8)),0);
 if(lines>5)return '小纸条放不下这么多行，减少换行或精简一点再试。';
 return '';
}
export function fitNote(element){
 let fits=false,size=14;
 for(;size>=12;size-=.25){
  element.style.fontSize=size+'px';
  if(element.scrollHeight<=element.clientHeight&&element.scrollWidth<=element.clientWidth){fits=true;break;}
 }
 if(!fits)element.style.fontSize='12px';
 return fits;
}

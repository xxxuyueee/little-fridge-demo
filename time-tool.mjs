const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'longOffset'});
export const TIME_TOOLS=[{name:'time_now',description:'Irvine 当前日期、星期、时间和 UTC 偏移。自动处理夏令时；无参数。',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
export function timeNow(args={},now=Date.now()){
 if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length)throw Object.assign(new Error('time_now 不需要参数。'),{status:400});
 const p=Object.fromEntries(formatter.formatToParts(new Date(now)).map(part=>[part.type,part.value]));
 return `${p.year}-${p.month}-${p.day} ${p.weekday} ${p.hour}:${p.minute} ${p.timeZoneName.slice(3)}`;
}

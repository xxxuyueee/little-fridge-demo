const fail=message=>Object.assign(new Error(message),{status:400});
export const ROUTINE_KINDS=['water','cooking','teeth'];
export const ROUTINE_DEFAULTS={water:{enabled:false,times:['10:00','14:00','18:00'],days:[0,1,2,3,4,5,6],texts:[]},cooking:{enabled:false,times:['11:30','18:30'],days:[0,1,2,3,4,5,6],texts:[]},teeth:{enabled:false,times:['08:30','21:30'],days:[0,1,2,3,4,5,6],texts:[]}};
const time=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
export const routineMinute=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
export function validateRoutines(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==3||Object.keys(raw).some(k=>!ROUTINE_KINDS.includes(k)))throw fail('日常提醒字段不对。');
 const result={};for(const kind of ROUTINE_KINDS){const s=raw[kind];if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).length!==4||Object.keys(s).some(k=>!['enabled','times','days','texts'].includes(k))||typeof s.enabled!=='boolean')throw fail('日常提醒字段不对。');
 if(!Array.isArray(s.times)||s.times.length>8||s.times.some(t=>!time(t))||new Set(s.times).size!==s.times.length)throw fail('每类最多 8 个时间，写成 HH:MM，不能重复。');
 if(!Array.isArray(s.days)||s.days.length>7||s.days.some(d=>!Number.isInteger(d)||d<0||d>6)||new Set(s.days).size!==s.days.length)throw fail('请选择一周里的日期。');
 if(!Array.isArray(s.texts)||s.texts.length>10||s.texts.some(t=>typeof t!=='string'||!t.trim()||t.length>100))throw fail('每类最多 10 条文案，每条 100 字以内。');
 if(s.enabled&&(!s.times.length||!s.days.length||!s.texts.length))throw fail('先选好时间、星期，填上涧写的文案，再开启。');
 result[kind]={enabled:s.enabled,times:s.times.slice().sort(),days:s.days.slice().sort((a,b)=>a-b),texts:s.texts.map(t=>t.trim())};}
 return result;
}
export function routineDue(schedule,local,slot){return !!schedule?.enabled&&schedule.days.includes(new Date(local.day+'T00:00:00Z').getUTCDay())&&schedule.times.includes(slot)&&schedule.texts.length>0&&local.minute>=routineMinute(slot)&&local.minute-routineMinute(slot)<5;}
export function routineText(schedule,day,slot){const dayIndex=Math.floor(Date.parse(day+'T00:00:00Z')/86400000),index=schedule.times.indexOf(slot);return schedule.texts[(dayIndex+index)%schedule.texts.length];}

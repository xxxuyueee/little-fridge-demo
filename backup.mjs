import { createHash } from 'node:crypto';
import { validateState } from './store.mjs';
export const BACKUP_FORMAT='little-fridge-backup';
export const BACKUP_MAX_BYTES=1024*1024;
export const fingerprint=state=>createHash('sha256').update(JSON.stringify(state)).digest('hex');
export function parseBackup(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('请选择完整的冰箱 JSON 备份文件。');
  let state;
  if(value.format===BACKUP_FORMAT){
    if(value.backupVersion!==1)throw new Error('暂不支持这个备份版本，请保留原文件。');
    state=validateState(value.state);
    if(typeof value.sha256!=='string'||value.sha256!==fingerprint(state))throw new Error('备份校验不一致，请重新导出，不要手动修改备份文件。');
  }else{
    // Compatibility with the original authenticated /api/state endpoint.
    // Deliberately require its full state; fridge_inspect only returns 12 events.
    if(value.version!==1)throw new Error('这不是完整备份。旧版请登录后从 /api/state 保存原始 JSON。');
    state=validateState(value);
  }
  return {state,sha256:fingerprint(state),counts:{foods:state.foods.length,magnets:state.magnets.length,events:state.events.length},revision:state.revision};
}
export function createBackup(state,mode) {
  const clean=validateState(state);
  return {format:BACKUP_FORMAT,backupVersion:1,exportedAt:new Date().toISOString(),sourceMode:mode,sha256:fingerprint(clean),state:clean};
}

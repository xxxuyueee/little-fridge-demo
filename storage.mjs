import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
// The prescribed Render mount is /var/data. Fail closed if persistent mode
// would otherwise silently write into the service's ephemeral filesystem.
export async function storageDirectory(env=process.env,readMounts=()=>readFile('/proc/self/mountinfo','utf8')) {
  const directory=env.FRIDGE_DATA_DIR||new URL('./state',import.meta.url).pathname;
  if(env.RENDER==='true'){
    if(!env.FRIDGE_DATA_DIR||!resolve(directory).startsWith('/var/data/'))throw new Error('正式版需要 FRIDGE_DATA_DIR=/var/data/fridge，并挂载 /var/data 持久磁盘。');
    const mounted=(await readMounts()).split('\n').some(line=>line.split(' ')[4]==='/var/data');
    if(!mounted)throw new Error('没有检测到 /var/data 持久磁盘。已停止启动，避免把冰箱写进临时存储。');
  }
  return directory;
}

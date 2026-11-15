import { configuration, createFridgeServer } from './http.mjs';
import { createStore } from './store.mjs';
const config=configuration();
const demoData=config.mode==='demo';
const store=await createStore(demoData?{demo:true}:{directory:process.env.FRIDGE_DATA_DIR||new URL('./state',import.meta.url).pathname});
const server=createFridgeServer({store,config,demoData});
server.listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('Our little fridge is ready.'));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{server.close();server.closeIdleConnections();});

import { configuration, createFridgeServer } from './http.mjs';
import { createStore } from './store.mjs';
import { storageDirectory } from './storage.mjs';
const config=configuration();
const demoData=config.mode==='demo';
const store=await createStore(demoData?{demo:true}:{directory:await storageDirectory()});
const server=createFridgeServer({store,config,demoData});
server.listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('Our little fridge is ready.'));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{server.close();server.closeIdleConnections();});

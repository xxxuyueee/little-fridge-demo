// In-memory preview. Never writes to the real fridge or exposes an MCP endpoint.
import { createFridgeServer } from './http.mjs';
import { createStore } from './store.mjs';
const store=await createStore({demo:true});
const server=createFridgeServer({store,demo:true});
const portIndex=process.argv.indexOf('--port');
const port=Number(portIndex>=0?process.argv[portIndex+1]:(process.env.PORT||5173));
server.listen(port,'0.0.0.0',()=>console.log(`Fridge preview: http://localhost:${port}`));

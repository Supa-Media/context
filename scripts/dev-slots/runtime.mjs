// Never import PR modules into the client. Only workerd sees the built worker.
// No external network, control-plane credentials or production bindings.
import {createRequire} from 'node:module';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const fromMcp=createRequire(join(process.cwd(),"apps/mcp/package.json"));
const {Miniflare,convertV4MiniflareOptions}=createRequire(fromMcp.resolve("wrangler/package.json"))("miniflare");
export async function open(slot,build,state){
  if(!/^dev-[12]$/.test(slot))throw Error('Expected dev-1 or dev-2');
  const modules=[{type:"ESModule",path:"worker.mjs",contents:readFileSync(join(build,"worker.mjs"),"utf8")},
    ...readdirSync(build).filter(f=>/^[a-zA-Z0-9_.-]+\.wasm$/.test(f)).map(path=>({type:"CompiledWasm",path,contents:readFileSync(join(build,path))}))];
  const mf=new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath:join(state,slot),isolatedResourcePersistencePath:join(state,slot),
    workers:[{name:slot,modules,compatibilityDate:"2026-08-01",compatibilityFlags:["nodejs_compat"],
      outboundService:()=>new Response("Offline dev workspace",{status:403}),
      bindings:{SLOT:slot,CONTROL_PLANE_URL:"https://control.invalid",CONTROL_PLANE_SECRET:"d".repeat(40),GATEWAY_SECRET:"d".repeat(64)},
      durableObjects:{WORKSPACE_STORE:{className:"WorkspaceStore",useSQLite:true}}
    }]
  }));
  const send=(path,method,body)=>mf.dispatchFetch("http://dev.invalid/"+path,{method,body});
  try{
    const boot=await send("boot","POST");
    if(!boot.ok)throw Error((await boot.text()).slice(0,500));
    const report=await boot.json();
    return {report,read:()=>send("notes","GET"),save:body=>send("notes","PUT",body),close:()=>mf.dispose()};
  }catch(e){await mf.dispose();throw e;}
}

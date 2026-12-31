// Never import PR modules into the client. Only workerd sees the built worker.
// No external network, control-plane credentials or production bindings.
import {createRequire} from 'node:module';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const fromMcp=createRequire(join(process.cwd(),"apps/mcp/package.json"));
const fromWrangler=createRequire(fromMcp.resolve("wrangler/package.json"));
const {Miniflare,convertV4MiniflareOptions,coupleWebSocket}=fromWrangler("miniflare");
const {WebSocketServer}=fromWrangler("ws");

const escapeXml=(s)=>String(s).replace(/[<>&'"]/g,(c)=>({"<":"&lt;",">":"&gt;","&":"&amp;","'":"&apos;",'"':"&quot;"}[c]));

/** An in-process S3-shaped bucket for the gateway's backup copies; nothing leaves the machine. */
function offlineBucket(){
  const objects=new Map();let seq=0;
  const header=(key)=>{const o=objects.get(key);return o?`"${o.etag}"`:null;};
  return async(request)=>{
    const url=new URL(request.url);
    const rawKey=decodeURIComponent(url.pathname);
    const key=rawKey.startsWith("/")?rawKey.slice(1):rawKey;
    if(request.method==="PUT"){
      const copy=request.headers.get("x-amz-copy-source");
      if(copy){
        const source=decodeURIComponent(copy.replace(/^\/[^/]+\//,"")).replace(/^\//,"");
        if(!objects.has(source))return new Response("<Error><Code>NoSuchKey</Code></Error>",{status:404});
        objects.set(key,objects.get(source));
        return new Response(`<CopyObjectResult><ETag>${escapeXml(header(key))}</ETag></CopyObjectResult>`,{status:200});
      }
      const ifNone=request.headers.get("if-none-match");
      const ifMatch=request.headers.get("if-match");
      if(ifNone==="*"&&objects.has(key))return new Response("",{status:412});
      if(ifMatch&&header(key)!==ifMatch)return new Response("",{status:412});
      const bytes=new Uint8Array(await request.arrayBuffer());
      objects.set(key,{etag:String(++seq),bytes});
      return new Response(null,{status:200,headers:{etag:header(key)}});
    }
    if(request.method==="DELETE"){objects.delete(key);return new Response(null,{status:204});}
    if(request.method==="GET"&&url.searchParams.get("list-type")==="2"){
      const bucket=rawKey.split("/").filter(Boolean)[0]??"";
      const root="/"+bucket+"/";
      const prefix=url.searchParams.get("prefix")??"";
      const inner=[...objects.keys()].filter((k)=>k.startsWith(root+prefix)).map((k)=>`<Contents><Key>${escapeXml(k.slice(root.length))}</Key><Size>${objects.get(k).bytes.byteLength}</Size><ETag>${escapeXml(header(k))}</ETag></Contents>`);
      return new Response(`<ListBucketResult>${inner.join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`,{status:200});
    }
    if(request.method==="GET"||request.method==="HEAD"){
      if(!objects.has(key))return new Response("<Error><Code>NoSuchKey</Code></Error>",{status:404});
      const held=objects.get(key);
      return new Response(request.method==="HEAD"?null:held.bytes,{status:200,headers:{etag:header(key),"content-length":String(held.bytes.byteLength),"last-modified":new Date(0).toUTCString(),"content-type":"text/markdown"}});
    }
    return new Response("Offline bucket",{status:403});
  };
}

/** The tiny piece of control-plane plumbing the offline workspace needs: moves' forwarding ledger. */
function offlineControlPlane(){
  const ledgers=new Map();
  const under=(path,prefix)=>path===prefix||path.startsWith(prefix+"/");
  const repoint=(path,from,to)=>path===from?to:from&&under(path,from)?to+path.slice(from.length):path;
  const add=(workspaceId,moves)=>{
    let entries=(ledgers.get(workspaceId)??[]).slice();
    for(const move of moves){
      const from=typeof move?.from==="string"?move.from:null;
      const to=typeof move?.to==="string"?move.to:null;
      if(!from||!to||from===to)continue;
      const kind=move.kind==="folder"?"folder":"note";
      entries=entries.map((e)=>kind==="folder"?(!e.to||under(e.to,from)?{...e,to:e.to?repoint(e.to,from,to):e.to}:e):(e.to===from?{...e,to}:e)).filter((e)=>e.from!==e.to).filter((e)=>!(e.from===from&&e.kind===kind));
      entries.push({from,to,kind,at:Date.now()});
    }
    ledgers.set(workspaceId,entries.slice(-200));
  };
  const handler=async(request)=>{
    const url=new URL(request.url);
    const path=url.pathname;
    if(path==="/gateway/tree/touch"&&request.method==="POST"){
      const body=await request.json().catch(()=>({}));
      if(Array.isArray(body.forwarding))add(body.workspaceId,body.forwarding);
      return Response.json({ok:true});
    }
    if(path==="/gateway/objects/behind"&&request.method==="POST"){
      return Response.json({behind:false});
    }
    if(path==="/gateway/rows/mirror"&&request.method==="POST"){
      const body=await request.json().catch(()=>({}));
      const changes=Array.isArray(body.changes)?body.changes:[];
      return Response.json({applied:changes.map((c)=>c.seq),skipped:[]});
    }
    if(path==="/gateway/tree/facts"&&request.method==="POST"){
      const body=await request.json().catch(()=>({}));
      if(body.ask==="forwarding"){
        const entries=ledgers.get(body.expectedWorkspaceId)??[];
        return Response.json({served:true,forwarding:entries});
      }
      return Response.json({served:false});
    }
    return new Response("Offline dev workspace: control plane unavailable",{status:503});
  };
  return {handler,record:(workspaceId,moves)=>{if(typeof workspaceId==="string"&&Array.isArray(moves))add(workspaceId,moves);}};
}

export async function open(slot,build,state){
  if(!/^dev-[12]$/.test(slot))throw Error('Expected dev-1 or dev-2');
  const modules=[{type:"ESModule",path:"worker.mjs",contents:readFileSync(join(build,"worker.mjs"),"utf8")},
    ...readdirSync(build).filter(f=>/^[a-zA-Z0-9_.-]+\.wasm$/.test(f)).map(path=>({type:"CompiledWasm",path,contents:readFileSync(join(build,path))}))];
  const bucket=offlineBucket();
  const controlPlane=offlineControlPlane();
  const outbound=async(request)=>{
    const url=new URL(request.url);
    if(url.hostname==="control.invalid")return await controlPlane.handler(request);
    if(url.hostname.endsWith(".example-fileops.test"))return await bucket(request);
    return new Response("Offline dev workspace",{status:403});
  };
  const baseOrigin="http://127.0.0.1:"+(slot==="dev-1"?49101:49102);
  const mf=new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath:join(state,slot),isolatedResourcePersistencePath:join(state,slot),
    workers:[{name:slot,modules,compatibilityDate:"2026-08-01",compatibilityFlags:["nodejs_compat"],
      outboundService:outbound,
      bindings:{SLOT:slot,CONTROL_PLANE_URL:"https://control.invalid",CONTROL_PLANE_SECRET:"d".repeat(40),GATEWAY_SECRET:"d".repeat(64),APP_ORIGIN:baseOrigin,PUBLIC_ORIGIN:baseOrigin,ALLOWED_ORIGINS:baseOrigin},
      durableObjects:{WORKSPACE_STORE:{className:"WorkspaceStore",useSQLite:true},LIVE_TICKET:{className:"LiveTicket"}}
    }]
  }));
  const dispatch=(path,init={})=>mf.dispatchFetch(baseOrigin+(path.startsWith("/")?path:"/"+path),init);
  const handleUpgrade=async(req,socket,head,path)=>{
    try{
      const headers={};
      for(const [key,value] of Object.entries(req.headers))if(typeof value==="string")headers[key]=value;
      const response=await mf.dispatchFetch(baseOrigin+path,{method:"GET",headers});
      const pair=response?.webSocket;
      if(response?.status!==101||!pair){socket.destroy();return;}
      const chosen=response.headers.get("sec-websocket-protocol")||undefined;
      const wss=new WebSocketServer({noServer:true,handleProtocols:(protocols)=>(chosen&&protocols.has(chosen)?chosen:[...protocols][0]??false)});
      wss.handleUpgrade(req,socket,head,(ws)=>{void coupleWebSocket(ws,pair);});
    }catch{socket.destroy();}
  };
  const send=(path,method,body)=>dispatch(path,{method,body});
  try{
    const boot=await send("boot","POST");
    if(!boot.ok)throw Error((await boot.text()).slice(0,500));
    const report=await boot.json();
    return {report,read:()=>send("notes","GET"),save:body=>send("notes","PUT",body),dispatch,handleUpgrade,recordForwarding:controlPlane.record,close:()=>mf.dispose()};
  }catch(e){await mf.dispose();throw e;}
}

import {createServer} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {join,resolve,extname,sep,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {open} from './runtime.mjs';
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2','.ico':'image/x-icon','.webp':'image/webp'};

const json=(v,status=200)=>[status,JSON.stringify(v),'application/json'];

export async function serve(dir,slot){
 const root=await realpath(join(dir,'web'));
 const db=await open(slot,join(dir,'api'),join(dir,'state'));
 const port=slot==='dev-1'?49101:49102;
 const host='127.0.0.1:'+port;
 const origin='http://'+host;
 let info=null;
 const workspaceInfo=async()=>{
   if(info!==null)return info;
   const r=await db.dispatch('/__harness/info');
   if(!r.ok)throw Error('Workspace info unavailable');
   info=await r.json();
   return info;
 };
 const auth=(token,jsonBody=false)=>({authorization:'Bearer '+token,...(jsonBody?{'content-type':'application/json'}:{})});
 const gateway=async(path,{method='POST',body,token,json:isJson=true}={})=>{
   const whose=token??(await workspaceInfo()).token;
   return await db.dispatch(path,{method,headers:auth(whose,isJson&&body!==undefined),...(body===undefined?{}:isJson?{body:JSON.stringify(body)}:{body})});
 };
 const rememberMove=async(from,to,kind='note')=>{try{const whose=await workspaceInfo();db.recordForwarding(whose.workspaceId,[{from,to,kind}]);}catch{}};
 async function readBody(req,limit=200000){
   let size=0;const pieces=[];
   for await(const part of req){size+=part.length;if(size>limit){const e=Error('Too large');e.code='TOO_LARGE';throw e;}pieces.push(part);}
   const buf=Buffer.concat(pieces);
   try{return buf.length===0?{}:JSON.parse(buf.toString('utf8'));}catch{const e=Error('Bad JSON');e.code='BAD_JSON';throw e;}
 }
 async function treePages(){
   const whose=await workspaceInfo();
   const entries=[];const folders=[];
   let cursor=null;let guard=0;
   do{
     const r=await gateway('/@'+whose.slug+'/files/tree',{body:cursor===null?{}:{cursor}});
     if(!r.ok)throw new Error('Tree unavailable: '+r.status);
     const page=await r.json();
     if(page?.full===true)return {entries:[],folders:[]};
     if(Array.isArray(page.entries))entries.push(...page.entries);
     if(Array.isArray(page.folders))folders.push(...page.folders);
     cursor=typeof page.cursor==='string'?page.cursor:null;
     guard+=1;
   }while(cursor!==null&&guard<100);
   return {entries,folders};
 }
 async function listing(folder=''){
   const path=String(folder??'').replace(/^\/+|\/+$/g,'');
   const {entries,folders}=await treePages();
   const rowList=await (await db.dispatch('/__harness/list')).json().catch(()=>({rows:[]}));
   const prefix=path===''?'':path+'/';
   const parentOf=(p)=>{const i=p.lastIndexOf('/');return i<=0?'':p.slice(0,i);};
   const out=[];
   const seenFolders=new Set();
   const addFolder=(fp,visibility)=>{
     if(typeof fp!=='string'||fp===''||fp===path||parentOf(fp)!==path||seenFolders.has(fp))return;
     seenFolders.add(fp);
     out.push({kind:'folder',path:fp,name:fp.slice(prefix.length),visibility:visibility??'private',inherited:visibility??'private',exception:false,readOnly:false});
   };
   for(const f of folders)addFolder(f?.path,f?.visibility);
   for(const r of Array.isArray(rowList?.rows)?rowList.rows:[])if(r.kind==='folder')addFolder(r.path,'private');
   for(const e of entries){
     const ep=typeof e?.path==='string'?e.path:'';
     if(!ep.startsWith(prefix)||parentOf(ep)!==path)continue;
     out.push({kind:'file',path:ep,name:ep.slice(prefix.length),visibility:e.visibility??'private',inherited:e.inherited??e.visibility??'private',exception:e.exception===true,readOnly:e.readOnly===true});
   }
   out.sort((a,b)=>(a.kind===b.kind?0:a.kind==='folder'?-1:1)||a.name.localeCompare(b.name));
   return {path,folderDefault:'private',truncated:false,manifestUsable:true,entries:out};
 }
 const conflictMessage={exists:'A file already exists at that path. Reload to see it.',gone:'That file was deleted somewhere else while you were editing it.',changed:'That file changed somewhere else while you were editing it.'};
 const refusalShape=(status,body,fallbackMessage)=>{
   const code=body?.code??(body?.error==='conflict'?'CONFLICT':body?.error==='not_object'?'FILE_NOT_FOUND':status===404?'FILE_NOT_FOUND':status===409?'CONFLICT':status===503?'STORAGE_FAILED':'UNKNOWN');
   return [status,{code,message:typeof body?.message==='string'?body.message:typeof body?.error_description==='string'?body.error_description:fallbackMessage,...(typeof body?.currentEtag==='string'?{currentEtag:body.currentEtag}:{})}];
 };
 async function fileOp(kind,args){
   const whose=await workspaceInfo();
   let path,body;
   if(kind==='moveEntry'){path='/files/move';body={from:args.from,to:args.to,...(args.expectedEtag?{expectedEtag:args.expectedEtag}:{}),...(args.followHeading?{followHeading:true}:{})};}
   else if(kind==='copyEntry'){path='/files/copy';body={from:args.from,to:args.to};}
   else if(kind==='duplicateEntry'){path='/files/duplicate';body={path:args.path};}
   else if(kind==='trashEntry'){path='/files/trash';body={path:args.path,...(args.expectedEtag?{expectedEtag:args.expectedEtag}:{})};}
   else if(kind==='restoreTrashEntry'){path='/files/restore';body={from:args.from,to:args.to};}
   else if(kind==='archiveEntry'){path='/files/move';body={from:args.path,archive:true,...(args.expectedEtag?{expectedEtag:args.expectedEtag}:{})};}
   else return [404,{code:'UNKNOWN',message:'Unknown file operation'}];
   const r=await gateway('/@'+whose.slug+path,{body});
   const text=await r.text();
   let data=null;try{data=JSON.parse(text);}catch{}
   if(r.status===200){if(path==='/files/move'&&data?.kind==='moved'&&typeof data.from==='string'&&typeof data.to==='string')await rememberMove(data.from,data.to,Array.isArray(data.paths)&&data.paths.length>1?'folder':'note');return [200,data];}
   if(r.status===409&&data?.error==='changed')return [409,{code:'CONFLICT',message:conflictMessage.changed,...(data.currentEtag?{currentEtag:data.currentEtag}:{})}];
   if(r.status===409&&data?.error==='taken')return [409,{code:'DESTINATION_EXISTS',message:'A file already exists at that path. Reload to see it.'}];
   if(r.status===404)return [404,{code:'FILE_NOT_FOUND',message:'That note is not there any more.'}];
   return refusalShape(r.status,data,'That did not work. Try again.');
 }
 async function action(name,args){
   const whose=await workspaceInfo();
   const who=String(name??'').split(/[:/]/).filter(Boolean).pop()??'';
   if(who==='mintConsoleGrant')return [200,{accessToken:whose.token,expiresAt:Date.now()+3600_000,scopes:['context:read','context:write','context:private']}];
   if(who==='listMyWorkspaces')return [200,[{workspaceId:whose.workspaceId,slug:whose.slug,name:'Ada (synthetic)',kind:'personal',role:'owner'}]];
   if(who==='listFiles')return [200,await listing(args?.path??'')];
   if(who==='readNote'){
     const r=await db.dispatch('/__harness/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:args?.path,...(args?.peek===true?{peek:true}:{})})});
     const data=await r.json().catch(()=>null);
     if(r.status===200)return [200,data];
     if(r.status===409&&data?.error==='not_object')return [404,{code:'FILE_NOT_FOUND',message:'That note is not there any more.'}];
     return refusalShape(r.status,data,'This note can\'t be loaded right now.');
   }
   if(who==='writeNote'){
     const body={workspaceId:args?.workspaceId??whose.workspaceId,path:args?.path,text:args?.text,...(args?.expectedEtag===undefined?{}:{expectedEtag:args.expectedEtag}),...(args?.pressedAt===undefined?{}:{pressedAt:args.pressedAt}),...(args?.onlyCurrent===true?{onlyCurrent:true,expectedNoteId:args.expectedNoteId}:{})};
     const r=await gateway('/@'+whose.slug+'/files/write',{body});
     const data=await r.json().catch(()=>null);
     if(r.status===200)return [200,data];
     if(r.status===409&&data?.error==='conflict'){
       const reason=data.code==='CONFLICT'?(/already exists/.test(data.message??'')?'exists':/deleted/.test(data.message??'')?'gone':'changed'):'changed';
       return [409,{code:'CONFLICT',message:data.message??conflictMessage[reason],...(data.currentEtag?{currentEtag:data.currentEtag}:{})}];
     }
     return refusalShape(r.status,data,'That did not work. Try again.');
   }
   if(who==='readNotes'){
     const paths=Array.isArray(args?.paths)?args.paths:[];
     const r=await gateway('/@'+whose.slug+'/files/read-many',{body:{paths,...(args?.plain===true?{plain:true}:{})}});
     let results=[];
     if(r.ok){const data=await r.json();results=Array.isArray(data.results)?data.results:[];}else if(r.status!==409){const data=await r.json().catch(()=>null);return refusalShape(r.status,data,'This note can\'t be loaded right now.');}
     const byPath=new Map(results.map((x)=>[x.path,x]));
     const final=[];
     for(const path of paths){
       const got=byPath.get(path);
       if(got&&got.outcome==='read'){final.push(got);continue;}
       if(got&&got.outcome==='deferred'){final.push(got);continue;}
       if(got&&got.outcome==='error'){final.push(got);continue;}
       const one=await db.dispatch('/__harness/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path})});
       if(one.status===200)final.push({path,outcome:'read',note:await one.json()});
       else final.push({path,outcome:'error',code:'FILE_NOT_FOUND',message:'That note is not there any more.'});
     }
     return [200,{kind:'notes',results:final}];
   }
   if(who==='notePaths'){
     const {entries}=await treePages();
     return [200,{paths:entries.map((e)=>e.path)}];
   }
   if(who==='createDirectory'){
     return [403,{code:'STORAGE_UNSAFE',message:'Creating folders is not part of the synthetic workspace API.'}];
   }
   if(['moveEntry','copyEntry','duplicateEntry','trashEntry','restoreTrashEntry','archiveEntry'].includes(who))return await fileOp(who,args??{});
   return [404,{code:'UNKNOWN',message:'This control-plane action is not stubbed in the offline synthetic workspace: '+who}];
 }
 const server=createServer(async (req,res)=>{
   const send=(code,body,mime='text/plain')=>{res.writeHead(code,{'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'self' data: blob:; connect-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'"});res.end(body);};
   const sendJson=(code,value)=>send(code,JSON.stringify(value),'application/json');
   try{
    if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))return send(403,'Wrong origin');
    const url=new URL(req.url,'http://'+host);
    const path=decodeURIComponent(url.pathname);
    // Legacy harness surface: three fixed base notes.
    if(req.method==='PUT'&&path==='/__dev/notes'&&req.headers['content-type']==='application/json'){
     let size=0;const pieces=[];
     for await (const part of req){size+=part.length;if(size>100000)return send(413,'Too large');pieces.push(part);}
     const r=await db.save(Buffer.concat(pieces));return send(r.status,await r.text(),'application/json');
    }
    if(req.method==='GET'&&(path==='/__dev/notes'||path==='/__dev/bootstrap.js')){
     const notes=await db.read();const payload=JSON.stringify(await notes.json());
     return path.endsWith('.js')?send(200,'globalThis.__devNotes='+payload+';','text/javascript'):send(200,payload,'application/json');
    }
    // Writable per-slot synthetic workspace API. Same origin as the app, so
    // independent browser windows share one workspace and one session.
    if(path.startsWith('/__dev/workspace')){
     if(req.method==='GET'&&path==='/__dev/workspace'){
       const whose=await workspaceInfo();
       return sendJson(200,{synthetic:true,...whose,gateway:{origin,endpoint:origin+'/mcp'},origin});
     }
     if(req.method==='GET'&&path==='/__dev/workspace/notes'){
       const r=await db.dispatch('/__harness/list');return send(r.status,await r.text(),'application/json');
     }
     if(req.method==='GET'&&path==='/__dev/workspace/listing'){
       return sendJson(200,await listing(url.searchParams.get('path')??''));
     }
     if(req.method==='POST'&&path==='/__dev/workspace/read'){
       const body=await readBody(req);
       const r=await db.dispatch('/__harness/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
       return send(r.status,await r.text(),'application/json');
     }
     if(req.method==='POST'&&path==='/__dev/workspace/write'){
       const body=await readBody(req);const whose=await workspaceInfo();
       if(body.workspaceId===undefined)body.workspaceId=whose.workspaceId;
       const r=await gateway('/@'+whose.slug+'/files/write',{body});
       return send(r.status,await r.text(),'application/json');
     }
     if(req.method==='POST'&&path==='/__dev/workspace/tree'){
       const body=await readBody(req);const whose=await workspaceInfo();
       const r=await gateway('/@'+whose.slug+'/files/tree',{body});
       return send(r.status,await r.text(),'application/json');
     }
     if(req.method==='POST'&&path==='/__dev/workspace/read-many'){
       const body=await readBody(req);const [status,value]=await action('readNotes',body);
       return sendJson(status,value);
     }
     if(req.method==='POST'&&path.startsWith('/__dev/workspace/files/')){
       const op=path.slice('/__dev/workspace/files/'.length);
       if(!['move','copy','duplicate','trash','restore'].includes(op))return sendJson(404,{error:'unknown_file_op'});
       const body=await readBody(req);const whose=await workspaceInfo();
       const r=await gateway('/@'+whose.slug+'/files/'+op,{body});
       const text=await r.text();
       if(op==='move'&&r.status===200){try{const data=JSON.parse(text);if(data?.kind==='moved'&&typeof data.from==='string'&&typeof data.to==='string')await rememberMove(data.from,data.to,Array.isArray(data.paths)&&data.paths.length>1?'folder':'note');}catch{}}
       return send(r.status,text,'application/json');
     }
     if(req.method==='POST'&&path==='/__dev/workspace/absent-only'){
       const body=await readBody(req);
       const r=await db.dispatch('/__harness/absent-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
       return send(r.status,await r.text(),'application/json');
     }
     if(req.method==='POST'&&path==='/__dev/workspace/action'){
       const {name,args}=await readBody(req);
       const [status,value]=await action(name,args);
       return sendJson(status,value);
     }
     return sendJson(404,{error:'unknown_workspace_route'});
    }
    // Real gateway routes under the app's own origin. Missing Authorization is
    // filled with the synthetic slot persona token, the only auth plumbing stub.
    const gatewayLike=path.startsWith('/@')||path.startsWith('/files/')||path.startsWith('/collaboration')||path.startsWith('/presence')||path.startsWith('/agent-activity')||path==='/mcp'||path.startsWith('/mcp/')||path.startsWith('/app/')||path.startsWith('/oauth/')||path.startsWith('/.well-known/')||path==='/agent'||path==='/inbox';
    if(gatewayLike){
      if(path.startsWith('/@')&&!(/^\/@[a-z0-9-]+\/(files|collaboration|presence|agent-activity|mcp|app)/.test(path)))return send(404,'Not available');
      const whose=await workspaceInfo();
      const headers={...(req.headers.authorization?{authorization:req.headers.authorization}:{authorization:'Bearer '+whose.token}),...(req.headers['content-type']?{'content-type':req.headers['content-type']}:{})};
      let bodyBytes=null;
      if(req.method!=='GET'&&req.method!=='HEAD'){
        const pieces=[];let size=0;
        for await(const part of req){size+=part.length;if(size>2_000_000)return send(413,'Too large');pieces.push(part);}
        bodyBytes=Buffer.concat(pieces);
      }
      const r=await db.dispatch(path,{method:req.method,headers,...(bodyBytes===null?{}:{body:bodyBytes})});
      const type=r.headers.get('content-type')||'application/json';
      const answer=Buffer.from(await r.arrayBuffer());
      if(req.method==='POST'&&/\/files\/move$/.test(path)&&r.status===200){
        try{const asked=JSON.parse(bodyBytes.toString('utf8'));const data=JSON.parse(answer.toString('utf8'));if(data?.kind==='moved'&&typeof data.from==='string'&&typeof data.to==='string')await rememberMove(data.from,data.to,Array.isArray(data.paths)&&data.paths.length>1?'folder':'note');}catch{}
      }
      return send(r.status,answer,type);
    }
    if(req.method!=='GET')return send(405,'Read only');
    if(path==='/') {res.writeHead(302,{location:'/e2e-fixture'});return res.end();}
    const name=await realpath(join(root,path==='/e2e-fixture'?'index.html':path));
    if(!name.startsWith(root+sep))return send(403,'Outside bundle');
    let body=await readFile(name);
    if(extname(name)==='.html')body=body.toString().replace('<head>','<head><script src="/__dev/bootstrap.js"></script>');
    return send(200,body,types[extname(name)]||'application/octet-stream');
   }catch(e){
     if(e?.code==='BAD_JSON')return sendJson(400,{error:'invalid_request'});
     if(e?.code==='TOO_LARGE')return send(413,'Too large');
     return send(404,'Not available');
   }
 });
 server.on('upgrade',async(req,socket,head)=>{
   try{
     if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host)){socket.destroy();return;}
     const path=decodeURIComponent(new URL(req.url,'http://'+host).pathname);
     if(path.startsWith('/@')||path.startsWith('/presence')||path.startsWith('/collaboration')||path.startsWith('/agent-activity')||path==='/mcp'||path.startsWith('/app/')){
       await db.handleUpgrade(req,socket,head,path);
     }else socket.destroy();
   }catch{socket.destroy();}
 });
 try{await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));}
 catch(e){await db.close();throw e;}
 return {url:origin,report:db.report,close:async()=>{server.close();server.closeAllConnections();await db.close();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const slot=process.argv[2], dir=resolve(process.argv[3]);
 const proof=JSON.parse(await readFile(join(dir,'revision.json'),'utf8'));
 if(proof.slot!==slot)throw Error('Wrong slot');
 const s=await serve(dir,slot);console.log(slot,proof.sha,s.url+'/e2e-fixture');
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{await s.close();process.exit(0);});
}

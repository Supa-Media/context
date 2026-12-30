import {createServer} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {join,resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {open} from './runtime.mjs';
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2','.ico':'image/x-icon','.webp':'image/webp'};
export async function serve(dir,slot){
 const root=await realpath(join(dir,'web'));
 const db=await open(slot,join(dir,'api'),join(dir,'state'));
 const port=slot==='dev-1'?49101:49102;
 const host='127.0.0.1:'+port;
 const server=createServer(async (req,res)=>{
   const send=(code,body,mime='text/plain')=>{res.writeHead(code,{'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'self' data: blob:; connect-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'"}); res.end(body);};
   try{
    if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))return send(403,'Wrong origin');
    const path=decodeURIComponent(new URL(req.url,'http://'+host).pathname);
    if(req.method==='PUT'&&path==='/__dev/notes'&&req.headers['content-type']==='application/json'){
     let size=0;const pieces=[];
     for await (const part of req){size+=part.length;if(size>100000)return send(413,'Too large');pieces.push(part);}
     const r=await db.save(Buffer.concat(pieces));return send(r.status,await r.text(),'application/json');
    }
    if(req.method!=='GET')return send(405,'Read only');
    if(path==='/__dev/notes'||path==='/__dev/bootstrap.js'){
     const notes=await db.read();const json=JSON.stringify(await notes.json());
     return path.endsWith('.js')?send(200,'globalThis.__devNotes='+json+';','text/javascript'):send(200,json,'application/json');
    }
    if(path==='/') {res.writeHead(302,{location:'/e2e-fixture'});return res.end();}
    const name=await realpath(join(root,path==='/e2e-fixture'?'index.html':path));
    if(!name.startsWith(root+sep))return send(403,'Outside bundle');
    let body=await readFile(name);
    if(extname(name)==='.html')body=body.toString().replace('<head>','<head><script src="/__dev/bootstrap.js"></script>');
    return send(200,body,types[extname(name)]||'application/octet-stream');
   }catch{return send(404,'Not available');}
 });
 try{await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));}
 catch(e){await db.close();throw e;}
 return {url:'http://'+host,report:db.report,close:async()=>{server.close();server.closeAllConnections();await db.close();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const slot=process.argv[2], dir=resolve(process.argv[3]);
 const proof=JSON.parse(await readFile(join(dir,'revision.json'),'utf8'));
 if(proof.slot!==slot)throw Error('Wrong slot');
 const s=await serve(dir,slot);console.log(slot,proof.sha,s.url+'/e2e-fixture');
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{await s.close();process.exit(0);});
}

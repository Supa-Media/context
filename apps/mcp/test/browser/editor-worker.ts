// Test-only entry point. No production config references it.
import worker, { LiveTicket, PresenceRoom } from "../../src/index.js";
import { storeForBinding } from "../../src/store/factory.js";
import { listFolder, readFile, writeFile, trashPath, restoreTrashedPath, movePath } from "../../../convex/functions/lib/fileOps";
export { LiveTicket, PresenceRoom };
export default {
  async fetch(request: Request, env: any, ctx: any) {
    const url = new URL(request.url);
    if (url.pathname !== "/__fixture/action") return worker.fetch(request, env, ctx);
    const headers = { "content-type":"application/json", "access-control-allow-origin":"http://127.0.0.1:8798", "access-control-allow-headers":"content-type,x-fixture-user" };
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const user = request.headers.get("x-fixture-user");
    if (!["ana","bo","reader"].includes(user ?? "")) return new Response("{}",{status:401,headers});
    const { name, args } = await request.json() as any;
    const store = storeForBinding(
      {
        provider: "r2-binding",
        bindingName: "LOCAL_BUCKET",
        capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
      },
      { NATIVE_BINDINGS: "LOCAL_BUCKET", LOCAL_BUCKET: env.LOCAL_BUCKET },
    );
    const rawStore = storeForBinding(
      {
        provider: "r2-binding",
        bindingName: "LOCAL_BUCKET",
        capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
      },
      { NATIVE_BINDINGS: "LOCAL_BUCKET", LOCAL_BUCKET: env.LOCAL_BUCKET },
      { rawObjects: true },
    );
    const clearance = { scope: "team" as const, names: new Set<string>() };
    try {
      let value: any;
      switch(name) {
        case "mintConsoleGrant": value = { accessToken:`cat_local_verification_token_${user}` }; break;
        case "listFiles": value = await listFolder(store, { path:args.path, clearance }); break;
        case "readNote": value = await readFile(store, { path:args.path, clearance }); break;
        case "readRaw": { const object = await store.get(args.path); value = object ? {text:await object.text(),etag:object.etag} : null; break; }
        case "readRawPhysical": {
          const object = await rawStore.get(args.path);
          value = object
            ? { text: await object.text(), etag: object.etag, contentType: object.contentType ?? object.httpMetadata?.contentType }
            : null;
          break;
        }
        case "writeNote":
          if(user === "reader") throw Object.assign(new Error("read only"),{code:"FORBIDDEN"});
          value = await writeFile(store,{...args,clearance,now:Date.now()}); break;
        case "trashNote":
          if(user !== "ana") throw Object.assign(new Error("owner only fixture action"),{code:"FORBIDDEN"});
          value = await trashPath(store,{...args,clearance,now:Date.now()}); break;
        case "restoreNote":
          if(user !== "ana") throw Object.assign(new Error("owner only fixture action"),{code:"FORBIDDEN"});
          value = await restoreTrashedPath(store,{...args,clearance}); break;
        case "list": value = []; break;
        case "notePaths": {
          const paths:string[]=[]; let cursor:string|undefined;
          do { const page=await env.LOCAL_BUCKET.list({cursor}); for(const o of page.objects) if(/^1-projects\/.*\.md$/.test(o.key)) paths.push(o.key); cursor=page.truncated?page.cursor:undefined; } while(cursor);
          value = { kind:"notePaths", paths, truncated:false }; break; }
        // Refused unless the run asks for a working rename: the condition in SUPA-383.
        case "moveEntry": {
          if(!args.renameOk) throw Object.assign(new Error("Test: rename refused"),{code:"STORAGE_FAILED"});
          value = { kind:"moved", ...(await movePath(store,{from:args.from,to:args.to,clearance,now:Date.now()})) }; break; }
        default: throw new Error(`Unhandled local action ${name}`);
      }
      return new Response(JSON.stringify(value),{headers});
    } catch(error:any) {
      return new Response(JSON.stringify({code:error.code??"ERROR",message:error.message,currentEtag:error.currentEtag}),{status:400,headers});
    }
  }
};

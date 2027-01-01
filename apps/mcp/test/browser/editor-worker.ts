// Test-only entry point. No production config references it.
import "../stubSessions.mjs";
import worker, { LiveTicket, PresenceRoom } from "../../src/index.js";
import { storeForBinding } from "../../src/store/factory.js";
import { readFile, writeFile } from "../../../convex/functions/lib/fileOps";
import { renameDocument } from "@context/collaboration";
export { LiveTicket, PresenceRoom };
/** This bucket has no workspace object, so a trash or a restore is the bytes at the other name and the history with them. */
const carry = async (store: any, from: string, to: string) => {
  const held = await store.get(from);
  if (held === null) throw Object.assign(new Error("not found"), { code: "FILE_NOT_FOUND" });
  await store.put(to, await held.text(), { onlyIf: { absent: true } });
  await store.delete(from);
  await renameDocument(store, from, to, { internalTrash: true });
  return { from, to };
};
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
          value = await carry(rawStore,args.path,`.context/trash/${new Date().toISOString().replace(/[:.]/g,"-")}/${args.path}`); break;
        case "restoreNote":
          if(user !== "ana") throw Object.assign(new Error("owner only fixture action"),{code:"FORBIDDEN"});
          value = await carry(rawStore,args.from,args.to); break;
        default: throw new Error(`Unhandled local action ${name}`);
      }
      return new Response(JSON.stringify(value),{headers});
    } catch(error:any) {
      return new Response(JSON.stringify({code:error.code??"ERROR",message:error.message,currentEtag:error.currentEtag}),{status:400,headers});
    }
  }
};

/**
 * SUPA-391 measurement, not a guard and not for merging: how often a new untitled note says "not found" after its tab closes
 * before the first save, and how often a second untitled note then erases its words, with the web editor switch on and off.
 * Real editor, saving code, device storage, gateway and file operations; stand-in sign-in; storage is local.
 *
 *   ARMS="natural:on:10,natural:off:10" PAIRS=2 WAIT=1400 OUT=/tmp/x.jsonl node closedTab391.mjs
 */

import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { mkdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { startLocalControlPlane } from "../localControlPlane.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATEWAY = "http://127.0.0.1:8699";
const PAGES = 8698;
const CONTROL = 8697;
const SECRET = "local-verification-secret-not-real";
const NOTE = "1-projects/verify.md";
const ANA = "cat_local_verification_token_ana";
const BO = "cat_local_verification_token_bo";
const READER = "cat_local_verification_token_reader";
const ANA_NAME = "@ana";
const BO_NAME = "@bo";
/** A tool with its own grant, which is what an agent writing a note actually is. */
const TOOL = "cat_local_verification_token_tool";
const MCP_DIR = join(HERE, "..", "..");
// A bucket of this run's own, thrown away first, so a second run is not a
// different test from the first one.
const STATE = join(MCP_DIR, ".wrangler", "closed-tab-391-state");

/**
 * The privacy manifest every real context already has.
 *
 * It cannot be written through the gateway — `privacy.md` is a reserved path,
 * deliberately, so no MCP client can rewrite the rules that govern it — and it
 * is created when the workspace is, which is a control-plane step this
 * verification does not run. So it is put into the bucket directly, exactly as
 * onboarding would leave it: default private, and **no folder rule**, so that
 * the rule this verification needs is the one `set_folder_visibility` writes
 * through the product's own path a moment later.
 */
const PRIVACY_MANIFEST = [
  "---",
  "role: privacy-manifest",
  "version: 1",
  "---",
  "",
  "# Privacy Map",
  "",
  "<!-- BEGIN BRAIN PRIVACY RULES -->",
  "",
  "```yaml",
  "default_visibility: private",
  "",
  "folder_defaults:",
  "  1-projects: team",
  "",
  "note_overrides:",
  "  # No exact-note overrides.",
  "```",
  "",
  "<!-- END BRAIN PRIVACY RULES -->",
  "",
].join("\n");

const results = [];
const ARTIFACTS=join(MCP_DIR,"../../artifacts/collaboration");

const check = (label, passed, detail = "") => {
  results.push({ label, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};

/** Wait for a condition, because a socket is not synchronous. */
async function until(fn, { timeout = 8000, every = 100 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, every));
  }
}

async function main() {
  const controlPlane = await startLocalControlPlane({
    port: CONTROL,
    gatewaySecret: SECRET,
    bindingName: "LOCAL_BUCKET",
  });

  const staticServer = spawn(process.execPath, [join(MCP_DIR,"../mobile/e2e/webkit/static-server.mjs"), join(MCP_DIR,"../mobile/web-build"), String(PAGES)], {stdio:"ignore"});
  const pages = {close: (done) => {staticServer.kill(); done();}};
  process.on("exit",()=>staticServer.kill());
  // The built Worker (`wrangler deploy --dry-run --outdir $WORKER_DIR --config wrangler.editor-verify.toml`) on
  // workerd itself: `wrangler dev`'s own proxy fell over part-way with several pairs of editors open.
  const { Miniflare, convertV4MiniflareOptions } = createRequire(process.env.MINIFLARE + "/package.json")(process.env.MINIFLARE);
  const built = process.env.WORKER_DIR;
  let workerLog = "";
  const worker = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1", port: 8699,
    modules: [{ type: "ESModule", path: join(built, "editor-worker.js") }, ...readdirSync(built).filter((f) => f.endsWith(".wasm")).map((f) => ({ type: "CompiledWasm", path: join(built, f) }))],
    modulesRoot: built,
    compatibilityDate: "2026-08-01",
    durableObjects: { PRESENCE_ROOM: { className: "PresenceRoom", useSQLite: true }, LIVE_TICKET: { className: "LiveTicket", useSQLite: true } },
    r2Buckets: { LOCAL_BUCKET: "local-verification" },
    bindings: { PUBLIC_ORIGIN: GATEWAY, ALLOWED_ORIGINS: "http://127.0.0.1:8698", CONTROL_PLANE_URL: "http://127.0.0.1:8697", GATEWAY_SECRET: SECRET, NATIVE_BINDINGS: "LOCAL_BUCKET" },
    handleRuntimeStdio: (out, err) => { out.on("data", (c) => { workerLog += c; }); err.on("data", (c) => { workerLog += c; }); },
  }));
  await worker.ready;
  await (await worker.getR2Bucket("LOCAL_BUCKET")).put("privacy.md", PRIVACY_MANIFEST);
  const stopWorker = () => { void worker.dispose().catch(() => {}); };

  const up = await until(
    async () => {
      try {
        const res = await fetch(`${GATEWAY}/.well-known/oauth-authorization-server`);
        return res.ok;
      } catch {
        return false;
      }
    },
    { timeout: 60_000 },
  );
  if (!up) {
    console.log("FAIL  the gateway did not start");
    console.log(workerLog.slice(-4000));
    process.exit(1);
  }

  // Playwright is pointed at the preinstalled browsers by PLAYWRIGHT_BROWSERS_PATH,
  // so let it resolve its own binary rather than hard-coding a path that moves
  // with the revision.
  /*
    Seed through the real MCP tools, not by writing into the bucket behind the
    gateway's back.

    Two things have to be true before a socket can open on a note: the note has
    to exist (`handlePresence` lists for it, and answers 404 for a path with
    nothing at it), and the people who are not the owner have to be able to see
    it (they connect at `team` tier, and a folder with no rule defaults to
    private). Both are set here the way a person would set them — `write_note`
    and `set_folder_visibility` over `/mcp` — so the fixture is the
    product's own save path rather than a bucket the test arranged to its own
    liking.
  */
  let rpcId = 0;
  const callTool = async (token, name, args) => {
    const response = await fetch(`${GATEWAY}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++rpcId,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    const text = await response.text();
    // The transport may answer as SSE; the payload is the same JSON either way.
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    const body = JSON.parse(line ? line.slice(6) : text);
    if (!response.ok || body?.error || body?.result?.isError === true) {
      const detail = body?.error?.message ?? body?.result?.content?.map((part) => part.text ?? "").join("\n") ?? text;
      console.log("FAIL  worker log:\n" + workerLog.slice(-6000));
      throw new Error(`${name} failed (${response.status}): ${detail}`);
    }
    return body.result ?? body;
  };

  const rawNote = async (path) => {
    const response = await fetch(`${GATEWAY}/__fixture/action`,{method:"POST",headers:{"content-type":"application/json","x-fixture-user":"ana"},body:JSON.stringify({name:"readRaw",args:{path}})});
    if(!response.ok) throw new Error(`raw read failed ${response.status}`);
    return await response.json();
  };
  const rawMarker = async (path) => {
    const response = await fetch(`${GATEWAY}/__fixture/action`,{method:"POST",headers:{"content-type":"application/json","x-fixture-user":"ana"},body:JSON.stringify({name:"readRawPhysical",args:{path}})});
    if(!response.ok) throw new Error(`physical read failed ${response.status}`);
    return await response.json();
  };

  const textOf = (result) =>
    (result?.content ?? []).map((part) => part.text ?? "").join("\n");

  const seed=async(path,content)=>{
    const response=await fetch(`${GATEWAY}/__fixture/action`,{method:"POST",headers:{"content-type":"application/json","x-fixture-user":"ana"},body:JSON.stringify({name:"writeNote",args:{path,text:content}})});
    if(!response.ok) throw new Error("seed "+path+": "+await response.text()+workerLog.slice(-1500));
  };
  const OUT=process.env.OUT ?? "/tmp/391-runs.jsonl";
  const PAIRS=Number(process.env.PAIRS ?? 5);
  const LOSS_WAIT=Number(process.env.LOSS_WAIT ?? 20000);
  const arms=(process.env.ARMS ?? "new:on:1").split(",").map((one)=>{const [kind,web,n,rename="refused",second="bo"]=one.split(":");return {kind,web,n:Number(n),rename,second};});
  // Interleaved, so every arm sees the same load.
  const queue=[];
  for(let i=0;i<Math.max(...arms.map(a=>a.n));i++) for(const arm of arms) if(i<arm.n) queue.push({...arm,i});
  const browser=await chromium.launch(process.env.PW_EXE?{executablePath:process.env.PW_EXE}:{});
  // Nothing leaves this machine. The app's own gateway file routes answer as the real ones do for a workspace that is
  // not on its object (409 not_object), so the app asks the control plane's file operations: the local ones.
  const away=new Map();
  const sealed=async(context)=>context.route((url)=>url.hostname!=="127.0.0.1",async(route)=>{
    const u=new URL(route.request().url());const key=u.origin+u.pathname;away.set(key,(away.get(key)??0)+1);
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"};
    if(route.request().method()==="OPTIONS") return route.fulfill({status:204,headers});
    if(u.pathname.includes("/files/")) return route.fulfill({status:409,headers,contentType:"application/json",body:JSON.stringify({error:"not_object"})});
    return route.abort();
  });
  const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
  const open=async(user,note,q)=>{
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    await sealed(context);
    const page=await context.newPage();
    const seen={moves:0,movesRefused:0,creates:0,writes:0,collabRefused:0,pageErrors:[],failed:0,serverErrors:0};
    page.on("requestfailed",(r)=>{if(r.url().includes(":8699"))seen.failed++;});
    page.on("response",async(r)=>{
      const url=r.url();
      if(url.includes(":8699")&&r.status()>=500)seen.serverErrors++;
      if(url.includes("/collaboration")&&r.status()>=400) seen.collabRefused++;
      if(!url.includes("/__fixture/action")||r.request().method()!=="POST")return;
      let body;try{body=r.request().postDataJSON();}catch{return;}
      if(body?.name==="moveEntry"){seen.moves++;if(!r.ok())seen.movesRefused++;}
      if(body?.name==="writeNote"){seen.writes++;if(body.args.expectedEtag===undefined)seen.creates++;}
    });
    page.on("pageerror",(e)=>seen.pageErrors.push(e.message.slice(0,200)));
    await page.goto(`http://127.0.0.1:${PAGES}/e2e-fixture?screen=collaboration&user=${user}&note=${encodeURIComponent(note)}&web=${q.web}&rename=${q.rename}&folder=${encodeURIComponent(q.folder)}`);
    await page.locator(".cm-content").waitFor({timeout:60000});
    await page.waitForFunction((n)=>window.fixture?.files.editor.path===n&&window.fixture.presence.settled,note,{timeout:30000});
    return {context,page,seen};
  };
  const state=(page)=>page.evaluate(()=>{const f=window.fixture;const c=f.presence.collaboration;return {path:f.files.editor.path,status:f.files.editor.status,etagKind:f.files.editor.etag?.startsWith("c2.")?"shared":f.files.editor.etag?"older":"none",liveSync:c!==undefined&&c!==null,collab:c?.status??null,saver:f.presence.canWrite,phase:f.presence.phase,members:f.presence.members.length,notice:f.files.notice??null,text:f.editorText()};});
  const type=async(page,words)=>{
    await page.locator(".cm-content").focus();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(words,{delay:15});
  };
  const stored=async(path)=>(await rawNote(path).catch(()=>null))?.text ?? null;
  const has=(path,word,timeout)=>until(async()=>((await stored(path))??"").includes(word),{timeout,every:250});

  const everythingOnDevice=(page)=>page.evaluate(async()=>{
    const out=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);out.push([k,localStorage.getItem(k)]);}
    for(const {name} of (await indexedDB.databases?.())??[]){
      const db=await new Promise((r)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>r(null);});if(!db)continue;
      for(const store of db.objectStoreNames){const got=await new Promise((r)=>{const q=db.transaction(store).objectStore(store).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>r([]);});out.push(["idb:"+name+"/"+store,JSON.stringify(got)]);}
      db.close();
    }
    return out;});
  const deviceHas=async(page,word)=>(await everythingOnDevice(page)).filter(([,v])=>(v??"").includes(word)).map(([k])=>k);
  const switchSeen=(page)=>page.evaluate(()=>({hook:window.fixture.noteUx,linkUsable:window.fixture.linkUsable,fadedLinks:document.querySelectorAll(".cm-note-link-unresolved").length}));
  const notesIn=async(folder,home)=>{const res=await fetch(`${GATEWAY}/__fixture/action`,{method:"POST",headers:{"content-type":"application/json","x-fixture-user":"ana"},body:JSON.stringify({name:"notePaths",args:{}})});return (await res.json()).paths.filter((one)=>one.startsWith(folder+"/")&&one!==home);};
  /*
    SUPA-391. kind "natural": type, WAIT ms, close the tab; whatever the app sends as it closes may land. kind "slow": the same
    on a connection where a new note's first save takes 2.5 s to leave the browser, so the tab closes under it.
  */
  const trial=async(q)=>{
    const tag=`${q.kind}${q.web}${q.i}${process.env.TAG??""}`.replace(/[^a-z0-9]/g,"");
    q={...q,folder:`1-projects/${tag}`};
    const row={kind:q.kind,web:q.web,i:q.i,tag,wait:Number(process.env.WAIT??1400)};
    const home=`${q.folder}/home.md`;
    await seed(home,`# Home\n\nsee [[Nowhere ${tag}]] here\n`);
    let context;
    try{
      const a=await open("ana",home,q);context=a.context;let page=a.page;
      const homeUrl=page.url();
      const urlFor=(note)=>homeUrl.replace(/note=[^&]*/,"note="+encodeURIComponent(note));
      let sent=0,holding=q.kind==="slow";
      await context.route((url)=>url.port==="8699"&&url.pathname==="/__fixture/action",async(route)=>{
        let body;try{body=route.request().postDataJSON();}catch{return route.continue();}
        if(body?.name==="writeNote"&&body.args.expectedEtag===undefined){sent++;if(holding) await sleep(2500);}
        return route.continue().catch(()=>{});
      });
      await sleep(500);row.switch=await switchSeen(page);
      const make=async(p,words)=>{
        await p.getByTestId("new-note").click();
        await p.waitForFunction((h)=>window.fixture.files.editor.path!==h&&window.fixture.files.editor.path!==null,home,{timeout:15000});
        await sleep(300);await p.locator(".cm-content").focus();await p.keyboard.press("ControlOrMeta+End");
        await p.keyboard.type(words,{delay:15});
        return (await state(p)).path;
      };
      // 1. New untitled note, a line, tab closed before the first save, reopened on the same device.
      const first=await make(page,"FIRSTNOTE words");row.first=first.slice(q.folder.length+1);
      await sleep(row.wait);
      row.typed=((await state(page)).text??"").includes("FIRSTNOTE words");
      row.keptBeforeClose=(await deviceHas(page,"FIRSTNOTE")).length;row.sentBeforeClose=sent;
      await page.close();await sleep(4000);holding=false;
      row.sentAfterClose=sent;row.gotThrough=((await stored(first))??"").includes("FIRSTNOTE");
      page=await context.newPage();
      await page.goto(urlFor(first));
      await page.waitForFunction(()=>window.fixture!==undefined,null,{timeout:60000});
      row.reopenSettled=await until(()=>page.evaluate((n)=>{const f=window.fixture.files;return (f.opening??null)===null&&(f.notFound===n||f.editor.path===n);},first),{timeout:20000});
      await sleep(1500);
      const x=await state(page);
      row.notFound=await page.evaluate((n)=>window.fixture.files.notFound===n,first);
      row.wordsShown=x.path===first&&(x.text??"").includes("FIRSTNOTE words");row.statusShown=x.status;
      row.keptOnDevice=(await deviceHas(page,"FIRSTNOTE")).length;
      row.step1=row.gotThrough?"save-got-through":!row.typed?"not-typed":row.notFound?"not-found":row.wordsShown?"words-shown":"other";
      if(process.env.SHOT) await page.screenshot({path:`${process.env.SHOT}-${tag}.png`});
      // 2. A second untitled note, same folder, same day, typed in and saved.
      await page.goto(homeUrl);
      await page.waitForFunction((n)=>window.fixture?.files.editor.path===n&&window.fixture.presence.settled,home,{timeout:30000});
      await sleep(500);row.switchAgain=await switchSeen(page);
      const second=await make(page,"SECONDNOTE words");row.second=second.slice(q.folder.length+1);
      row.secondSaved=await has(second,"SECONDNOTE",20000);
      await sleep(2500);
      row.secondEndedAt=(await state(page)).path?.slice(q.folder.length+1);row.sameName=second===first;
      row.firstInStorage=[];
      for(const p of await notesIn(q.folder,home)) if(((await stored(p))??"").includes("FIRSTNOTE")) row.firstInStorage.push(p.slice(q.folder.length+1));
      row.firstOnDevice=(await deviceHas(page,"FIRSTNOTE")).length;
      row.firstOnScreen=((await state(page)).text??"").includes("FIRSTNOTE");
      row.step2=!row.secondSaved?"second-not-saved":row.firstInStorage.length||row.firstOnDevice||row.firstOnScreen?"first-kept":"first-gone";
      // The switch, by what it does: pressing a link to a note that isn't there makes the note only with it on.
      await page.goto(homeUrl);
      await page.waitForFunction((n)=>window.fixture?.files.editor.path===n&&window.fixture.presence.settled&&window.fixture.files.notePathsIndexed===true,home,{timeout:30000});
      await page.locator(".cm-note-link-unresolved").first().click({timeout:8000});
      const made=async()=>(await notesIn(q.folder,home)).some((one)=>one.includes("Nowhere"));
      row.linkMadeNote=q.web==="on"?await until(made,{timeout:10000}):(await sleep(4000),await made());
      row.switchProved=row.switch.hook===(q.web==="on")&&row.switchAgain.hook===(q.web==="on")&&row.linkMadeNote===(q.web==="on");
      row.pageErrors=a.seen.pageErrors;
      row.outcome=row.step1+"/"+row.step2;
      return row;
    } finally {await context?.close().catch(()=>{});}
  };
  const rows=[];
  const t0=Date.now();
  await Promise.all(Array.from({length:PAIRS},async()=>{
    for(;;){
      const q=queue.shift();if(!q)return;
      let row;
      try{row=await trial(q);}catch(e){row={kind:q.kind,web:q.web,i:q.i,outcome:"broke",error:String(e.message).slice(0,400)};}
      row.at=Math.round((Date.now()-t0)/1000);
      rows.push(row);appendFileSync(OUT,JSON.stringify(row)+"\n");
      console.log(row.at+"s",row.kind,row.web,row.i,row.outcome,"sent="+row.sentBeforeClose+"/"+row.sentAfterClose,"switch="+JSON.stringify(row.switch),"proved="+row.switchProved,"kept="+row.keptBeforeClose+"/"+row.keptOnDevice+"/"+row.firstOnDevice,row.error??"");
    }
  }));
  const tally={};
  for(const r of rows){const k=[r.kind,"web-"+r.web].join(" ");tally[k]??={};tally[k][r.outcome]=(tally[k][r.outcome]??0)+1;}
  console.log("answered here, not sent:",JSON.stringify([...away]));
  console.log(JSON.stringify(tally,null,1));
  if(process.env.LOG) writeFileSync(process.env.LOG,workerLog);
  await browser.close();stopWorker();await controlPlane.close();pages.close(()=>{});process.exit(0);
}
main().catch(error=>{console.error(error);process.exit(1)});

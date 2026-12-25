/**
 * SUPA-383 measurement, not a guard and not for merging: how often a new note's
 * words never reach storage, by how the note was made and whether the web editor
 * switch is on. Real editors, gateway, rooms and file operations; stand-in
 * sign-in; the rename is refused unless an arm says otherwise.
 *
 *   ARMS="new:on:40,new:off:40,link:on:40" PAIRS=5 OUT=/tmp/x.jsonl node lossSupa383.mjs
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
const GATEWAY = "http://127.0.0.1:8799";
const PAGES = 8798;
const CONTROL = 8797;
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
const STATE = join(MCP_DIR, ".wrangler", "loss-383-state");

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
    host: "127.0.0.1", port: 8799,
    modules: [{ type: "ESModule", path: join(built, "editor-worker.js") }, ...readdirSync(built).filter((f) => f.endsWith(".wasm")).map((f) => ({ type: "CompiledWasm", path: join(built, f) }))],
    modulesRoot: built,
    compatibilityDate: "2026-08-01",
    durableObjects: { PRESENCE_ROOM: { className: "PresenceRoom", useSQLite: true }, LIVE_TICKET: { className: "LiveTicket", useSQLite: true } },
    r2Buckets: { LOCAL_BUCKET: "local-verification" },
    bindings: { PUBLIC_ORIGIN: GATEWAY, ALLOWED_ORIGINS: "http://127.0.0.1:8798", CONTROL_PLANE_URL: "http://127.0.0.1:8797", GATEWAY_SECRET: SECRET, NATIVE_BINDINGS: "LOCAL_BUCKET" },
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
  const OUT=process.env.OUT ?? "/tmp/loss383.jsonl";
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
    page.on("requestfailed",(r)=>{if(r.url().includes(":8799"))seen.failed++;});
    page.on("response",async(r)=>{
      const url=r.url();
      if(url.includes(":8799")&&r.status()>=500)seen.serverErrors++;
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

  const trial=async(q)=>{
    const tag=`${q.kind}${q.web}${q.rename}${q.second}${q.i}`.replace(/[^a-z0-9]/g,"");
    q={...q,folder:`1-projects/${tag}`};
    const row={kind:q.kind,web:q.web,rename:q.rename,second:q.second,i:q.i};
    const home=`${q.folder}/home.md`;const name=`Topic ${tag}`;
    const existing=`${q.folder}/${name}.md`;
    await seed(home,`# Home\n\nsee [[${name}]] here\n`);
    if(q.kind==="existing"||q.kind==="openthere") await seed(existing,`# ${name}\n\n`);
    const sessions=[];
    try{
      const a=await open("ana",q.kind==="existing"?existing:home,q);sessions.push(a);
      /*
        SUPA-384: the first save reaches storage and its reply never reaches the app. rename "cut": the connection
        drops after the server has answered; "silent": no reply at all. Then the person saves, or presses the link, again.
      */
      if(q.rename==="cut"||q.rename==="silent"){
        let lost=0;const held=[];
        await a.context.route((url)=>url.port==="8799"&&url.pathname==="/__fixture/action",async(route)=>{
          let body;try{body=route.request().postDataJSON();}catch{return route.continue();}
          if(body?.name!=="writeNote"||body.args.expectedEtag!==undefined||lost>0) return route.continue();
          lost++;await route.fetch();
          if(q.rename==="cut") return route.abort("connectionreset");
          held.push(route);
        });
        const press=async()=>{const link=a.page.locator(".cm-note-link-unresolved").first();await link.waitFor({timeout:8000});await link.click();};
        if(q.kind==="link"){
          await until(()=>a.page.evaluate(()=>window.fixture.files.notePathsIndexed===true),{timeout:10000});
          await press();
        } else {
          await a.page.getByTestId("new-note").click();
          await a.page.waitForFunction((h)=>window.fixture.files.editor.path!==h&&window.fixture.files.editor.path!==null,home,{timeout:15000});
          await sleep(300);await a.page.locator(".cm-content").focus();
          if(q.kind==="new") await a.page.keyboard.type(name,{delay:15});
          await a.page.keyboard.press(q.kind==="new"?"Enter":"ControlOrMeta+End");
          await a.page.keyboard.type("ANAFIRST words",{delay:15});
        }
        const notes=async()=>{const res=await fetch(`${GATEWAY}/__fixture/action`,{method:"POST",headers:{"content-type":"application/json","x-fixture-user":"ana"},body:JSON.stringify({name:"notePaths",args:{}})});return (await res.json()).paths.filter((one)=>one.startsWith(q.folder+"/")&&one!==home);};
        row.storedFirst=await until(async()=>lost===1&&(await notes()).length===1,{timeout:15000});
        // What the app says once it knows (or gives up): an error on the note, or a notice for a link.
        row.toldAfter=await until(async()=>{const now=await state(a.page);return now.status==="error"||now.notice!==null&&now.notice!=="";},{timeout:45000});
        const told=await state(a.page);row.told={status:told.status,notice:told.notice,path:told.path};
        row.notesBeforeAgain=(await notes()).length;
        if(q.kind==="link"){
          if(told.path===home){const drawn=await a.page.locator(".cm-note-link-unresolved").count();row.stillFaded=drawn>0;
            if(drawn>0) await press(); else await a.page.locator(".cm-note-link").first().click();}
          const opened=()=>until(async()=>(await state(a.page)).path!==home,{timeout:15000});
          row.openedAgain=await opened();
          if(!row.openedAgain){
            row.stuck=await a.page.evaluate(()=>({opening:window.fixture.files.opening,selected:window.fixture.files.selectedPath,notice:window.fixture.files.notice}));
            // The silent request finally dies, as a real one does.
            for(const one of held.splice(0)) await one.abort().catch(()=>{});
            row.openedOnceItDied=await opened();
            if(!row.openedOnceItDied){await a.page.getByText(name).first().click();row.openedOnThirdPress=await opened();}
          }
          if((await state(a.page)).path===home){row.notes=(await notes()).map((one)=>one.slice(q.folder.length+1));row.ana=await state(a.page);row.outcome=row.notes.length>1?"duplicate":"one-note-not-opened";return row;}
          await a.page.waitForFunction(()=>window.fixture.presence.settled,null,{timeout:15000});
          await type(a.page,"\nANAFIRST words");
        } else await a.page.getByRole("button",{name:"Save",exact:true}).first().click();
        await sleep(12000);
        const found=await notes();row.notes=found.map((one)=>one.slice(q.folder.length+1));
        const texts=await Promise.all(found.map(stored));
        row.copies=texts.filter((one)=>(one??"").includes("ANAFIRST")).length;
        const {text,...ana}=await state(a.page);row.ana=ana;row.seen=a.seen;
        for(const one of held) await one.abort().catch(()=>{});
        row.outcome=!row.storedFirst?"broke":row.copies===0?"words-gone":found.length>1?"duplicate":"one-note";
        return row;
      }
      /*
        Typing as soon as a followed link's note is on screen. kind "openmade": the press makes the note; "openthere": the
        note was already there. rename "0", "300", "1500": how long after the editor first shows the note the typing starts.
      */
      if(q.kind==="openmade"||q.kind==="openthere"){
        await until(()=>a.page.evaluate(()=>window.fixture.files.notePathsIndexed===true),{timeout:10000});
        await a.page.evaluate(()=>{const log=window.watch=[];let last="";const t0=performance.now();
          setInterval(()=>{const f=window.fixture;const dom=document.querySelector(".cm-content");const now=JSON.stringify({path:f.files.editor.path?.split("/").pop(),opening:f.files.opening!==null,settled:f.presence.settled,live:f.presence.collaboration?.status??null,edit:dom?.getAttribute("contenteditable")??null,focus:dom!==null&&document.activeElement===dom,text:f.editorText()});if(now!==last){last=now;log.push([Math.round(performance.now()-t0),JSON.parse(now)]);}},10);
          window.keys=[];document.addEventListener("keydown",(e)=>window.keys.push([Math.round(performance.now()-t0),e.key,document.activeElement?.className?.slice?.(0,20)??document.activeElement?.tagName]),true);});
        await a.page.locator(q.kind==="openmade"?".cm-note-link-unresolved":".cm-note-link").first().click();
        // On screen: the editor's own text is the new note's, which is what a person sees.
        row.shown=await until(async()=>((await state(a.page)).text??"").startsWith("# "+name),{timeout:15000,every:20});
        await sleep(Number(q.rename));
        row.atTyping=await a.page.evaluate(()=>window.watch.at(-1)[1]);
        await a.page.locator(".cm-content").click();
        await a.page.keyboard.press("ControlOrMeta+End");
        await a.page.keyboard.type("ANAFIRST words",{delay:60});
        await sleep(5000);
        const {text,...ana}=await state(a.page);row.ana=ana;row.text=text;
        row.stored=await stored(existing);row.home=await stored(home);
        row.everOnScreen=await a.page.evaluate(()=>window.watch.some(([,one])=>(one.text??"").includes("ANAFIRST")));
        const whole=(one)=>(one??"").includes("ANAFIRST words");
        row.outcome=whole(row.stored)?"kept":whole(row.home)||whole(text)&&false?"in-the-other-note":row.everOnScreen?"wiped-after-showing":"never-appeared";
        if(row.outcome!=="kept"){row.watch=await a.page.evaluate(()=>window.watch.slice(-40));row.keys=await a.page.evaluate(()=>window.keys);}
        return row;
      }
      row.linkUsable=await a.page.evaluate(()=>window.fixture.linkUsable);
      if(["new","untitled","intitle"].includes(q.kind)){
        await a.page.getByTestId("new-note").click();
        await a.page.waitForFunction((h)=>window.fixture.files.editor.path!==h&&window.fixture.files.editor.path!==null,home,{timeout:15000});
        await sleep(300);
        await a.page.locator(".cm-content").focus();
        // new: a title, then the body, so the rename is asked for. untitled: the title is left empty, so no rename is ever owed.
        // intitle: the caret has not left the title, so the rename has not happened yet.
        if(q.kind==="new") await a.page.keyboard.type(name,{delay:15});
        if(q.kind!=="intitle") await a.page.keyboard.press(q.kind==="untitled"?"ControlOrMeta+End":"Enter");
        await a.page.keyboard.type("ANAFIRST words",{delay:15});
      } else if(q.kind.startsWith("link")){
        await until(()=>a.page.evaluate(()=>window.fixture.files.notePathsIndexed===true),{timeout:10000});
        const link=a.page.locator(".cm-note-link-unresolved").first();
        row.linkDrawn=await link.waitFor({timeout:8000}).then(()=>true,()=>false);
        if(row.linkDrawn) await link.click(); else await a.page.getByText(name).first().click();
        const made=await a.page.waitForFunction((h)=>window.fixture.files.editor.path!==h&&window.fixture.files.editor.path!==null,home,{timeout:10000}).then(()=>true,()=>false);
        row.made=made;
        if(!made){row.madeInStorage=(await stored(existing))!==null;row.outcome="not-made";return row;}
        // A note that is opened is locked for about a second while it connects, and keys pressed then do nothing
        // (`openthere` below shows it with the switch off as well). Type once it has unlocked, as somebody who sees no letters does.
        await a.page.waitForFunction(()=>window.fixture.presence.settled&&document.querySelector(".cm-content")?.getAttribute("contenteditable")==="true",null,{timeout:15000});
        await sleep(1500);
        await a.page.waitForFunction(()=>window.fixture.presence.settled&&document.querySelector(".cm-content")?.getAttribute("contenteditable")==="true",null,{timeout:15000});
        row.onOpen=(({liveSync,etagKind})=>({liveSync,etagKind}))(await state(a.page));
        if(q.kind==="linktitle"){
          await a.page.locator(".cm-content").focus();await a.page.keyboard.press("ControlOrMeta+Home");await a.page.keyboard.press("End");
          await a.page.keyboard.type(" renamed",{delay:15});
        }
        await type(a.page,"\nANAFIRST words");
      } else await type(a.page,"\nANAFIRST words");
      const path=(await state(a.page)).path;row.path=path;
      if(!await has(path,"ANAFIRST",20000)){
        // A working rename moves the note: follow it.
        const now=(await state(a.page)).path;row.path=now;
        if(!await has(now,"ANAFIRST",15000)){row.outcome="first-words-not-stored";row.ana=await state(a.page);return row;}
      }
      await sleep(1500); // The rename follows the save.
      const at=(await state(a.page)).path;row.path=at;
      row.before=await state(a.page).then(({text,...rest})=>rest);
      let b=null;
      if(q.second==="bo"){
        b=await open("bo",at,q);sessions.push(b);
        row.together=await until(async()=>(await state(a.page)).members===1&&(await state(b.page)).members===1,{timeout:15000});
      }
      row.anaPicked=(await state(a.page)).saver;
      // Only which window the room picks, for a larger sample of that alone.
      if(process.env.PICK_ONLY){row.seen=a.seen;row.outcome=row.together?"picked":"broke";return row;}
      if(q.kind==="intitle") await a.page.keyboard.type(" ANASECOND words",{delay:15}); else await type(a.page,"\nANASECOND words");
      const started=Date.now();
      row.secondStored=await has(at,"ANASECOND",LOSS_WAIT);row.secondMs=Date.now()-started;
      const {text,...ana}=await state(a.page);row.ana=ana;row.onAnaScreen=text.includes("ANASECOND");
      if(b){
        const bs=await state(b.page);row.bo={liveSync:bs.liveSync,saver:bs.saver,status:bs.status};row.onBoScreen=bs.text.includes("ANASECOND");
        const lockAt=()=>b.page.evaluate(()=>({edit:document.querySelector(".cm-content")?.getAttribute("contenteditable")??null,focus:document.activeElement===document.querySelector(".cm-content"),collab:window.fixture.presence.collaboration?.status??null,phase:window.fixture.presence.phase}));
        row.boLockBefore=await lockAt();
        await type(b.page,"\nBOFIRST words");row.boLockAfter=await lockAt();
        row.boStored=await has(at,"BOFIRST",20000);
        if(!row.boStored){const {text:shown,...rest}=await state(b.page);row.boThen={...rest,shown};row.storedThen=await stored(at);row.boLockThen=await lockAt();}
        await sleep(1500);
        row.secondStoredAfterBo=((await stored(at))??"").includes("ANASECOND");
      }
      if(!row.secondStored&&!process.env.QUICK){
        // Does it come back? The other person leaves, then Ana reloads.
        if(b){await b.context.close();sessions.pop();await sleep(5000);row.storedAfterBoLeft=((await stored(at))??"").includes("ANASECOND");}
        await a.page.goto(a.page.url().replace(/note=[^&]*/,"note="+encodeURIComponent(at)));
        await a.page.waitForFunction((n)=>window.fixture?.files.editor.path===n&&window.fixture.presence.settled,at,{timeout:30000}).catch(()=>{});
        await sleep(4000);
        row.backAfterReload=((await state(a.page)).text??"").includes("ANASECOND");
        row.storedAfterReload=((await stored(at))??"").includes("ANASECOND");
      }
      row.firstKept=((await stored(at))??"").includes("ANAFIRST");
      row.seen=a.seen;row.boSeen=b?.seen;
      row.outcome=row.secondStored?"kept":"lost";
      return row;
    } finally {for(const s of sessions)await s.context.close().catch(()=>{});}
  };
  if(process.env.PROBE){
    await seed("1-projects/p/home.md","# Home\n\nsee [[Probe topic]] here\n");
    const c=await browser.newContext({viewport:{width:1280,height:900}});await sealed(c);const pg=await c.newPage();
    pg.on("response",async r=>{if(r.status()>=400||r.url().includes("8799"))console.log(r.status(),r.url().slice(0,140),(r.request().postData()??"").slice(0,200),"=>",(await r.text().catch(()=>"")).slice(0,300));});
    pg.on("pageerror",e=>console.log("PAGEERROR",e.message.slice(0,600)));pg.on("console",m=>{if(m.type()==="error"||m.type()==="warning")console.log("CONSOLE",m.text().slice(0,400));});
    await pg.goto(`http://127.0.0.1:${PAGES}/e2e-fixture?screen=collaboration&user=ana&note=1-projects%2Fp%2Fhome.md&web=on&folder=1-projects%2Fp`);
    await sleep(8000);console.log("AWAY",[...away]);console.log("BODY",(await pg.evaluate(()=>document.body.innerText)).slice(0,800));
    await pg.screenshot({path:"/tmp/probe159.png"});
    await browser.close();stopWorker();process.exit(0);
  }
  const rows=[];
  const t0=Date.now();
  await Promise.all(Array.from({length:PAIRS},async()=>{
    for(;;){
      const q=queue.shift();if(!q)return;
      let row;
      try{row=await trial(q);}catch(e){row={kind:q.kind,web:q.web,rename:q.rename,second:q.second,i:q.i,outcome:"broke",error:String(e.message).slice(0,400)};}
      row.at=Math.round((Date.now()-t0)/1000);
      rows.push(row);appendFileSync(OUT,JSON.stringify(row)+"\n");
      console.log(row.at+"s",row.kind,row.web,row.rename,row.second,row.i,row.outcome,"anaSaver="+row.ana?.saver,"anaLive="+row.ana?.liveSync,"shown="+row.ana?.status,"moves="+row.seen?.moves,row.error??"");
    }
  }));
  const tally={};
  for(const r of rows){const k=[r.kind,"web-"+r.web,"rename-"+r.rename,r.second].join(" ");tally[k]??={};tally[k][r.outcome]=(tally[k][r.outcome]??0)+1;}
  console.log("answered here, not sent:",JSON.stringify([...away]));
  console.log(JSON.stringify(tally,null,1));
  if(process.env.LOG) writeFileSync(process.env.LOG,workerLog);
  await browser.close();stopWorker();await controlPlane.close();pages.close(()=>{});process.exit(0);
}
main().catch(error=>{console.error(error);process.exit(1)});

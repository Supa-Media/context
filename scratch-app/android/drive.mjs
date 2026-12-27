// Real touches (adb) on Chrome in the Android emulator; the page is read through Chrome's debugging port. Made-up data only.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { execFileSync } from "node:child_process";
import steps from "./steps.mjs";

const [root, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const log = (m) => { console.log(m); appendFileSync(join(out, "results.log"), m + "\n"); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 64e6 });
const sh = (c) => adb("shell", c).toString().trim();

const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const probe = `<script>(()=>{window.__touch=null;addEventListener("touchstart",e=>{const t=e.touches[0];window.__touch=[t.clientX,t.clientY]},true);window.__errors=[];addEventListener("error",e=>window.__errors.push(String(e.message).slice(0,160)));
const vv=()=>window.visualViewport;
const shown=(el)=>{const r=el.getBoundingClientRect();if(r.width<1||r.height<1)return null;const x=r.left+r.width/2,y=r.top+r.height/2;if(x<0||x>innerWidth||y<vv().offsetTop||y>vv().offsetTop+vv().height)return null;const h=document.elementFromPoint(x,y);return h&&(el===h||el.contains(h)||h.contains(el))?r:null};
window.__find=(q)=>{let all=[];if(q.testid)all=[...document.querySelectorAll('[data-testid="'+q.testid+'"]')];else if(q.label){const re=new RegExp(q.label);all=[...document.querySelectorAll("[aria-label]")].filter(e=>re.test(e.getAttribute("aria-label")))}else if(q.text){all=[...document.querySelectorAll("body *")].filter(e=>e.textContent.trim()===q.text&&![...e.children].some(c=>c.textContent.trim()===q.text))}const hit=all.map(e=>[e,shown(e)]).filter(p=>p[1]);const p=hit[q.last?hit.length-1:0];return p?{x:p[1].left+p[1].width/2,y:p[1].top+p[1].height/2-vv().offsetTop,w:Math.round(p[1].width),h:Math.round(p[1].height)}:null};
window.__state=()=>{const inView=(sel)=>[...document.querySelectorAll(sel)].filter(e=>shown(e));
const small=inView('[role="button"],button,a[href],input,textarea,[role="tab"],[role="checkbox"]').map(e=>{const r=e.getBoundingClientRect();return{n:(e.getAttribute("aria-label")||e.textContent||"").trim().slice(0,30),w:Math.round(r.width),h:Math.round(r.height)}}).filter(t=>t.w<44||t.h<44);
const scrollers=[...document.querySelectorAll("body *")].filter(e=>e.scrollHeight>e.clientHeight+4&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)&&e.clientHeight>150&&shown(e)).map(e=>({id:e.closest("[data-testid]")?.dataset.testid,top:Math.round(e.scrollTop),max:e.scrollHeight-e.clientHeight}));
const sideways=[...document.querySelectorAll("body *")].filter(e=>e.scrollWidth>e.clientWidth+2&&/(auto|scroll)/.test(getComputedStyle(e).overflowX)&&shown(e)).map(e=>({id:e.closest("[data-testid]")?.dataset.testid,w:e.clientWidth,sw:e.scrollWidth}));
return{url:location.pathname.slice(1)+location.search,w:innerWidth,h:Math.round(vv().height),inner:innerHeight,overflowX:document.documentElement.scrollWidth-innerWidth,labels:inView("[aria-label]").map(e=>e.getAttribute("aria-label").slice(0,50)).slice(0,40),text:document.body.innerText.replace(/\\n+/g," / ").slice(0,300),scrollers,sideways,small:small.slice(0,25),mark:window.__mark||null,errors:window.__errors}}})()</script>`;
createServer((q, r) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname === "/before.html") { r.setHeader("content-type", "text/html"); const to = u.searchParams.get("to"); return r.end('<!doctype html><head><meta name="viewport" content="width=device-width,initial-scale=1">' + probe + "</head><body style='min-height:100vh;margin:0'><p>plain page " + (u.searchParams.get("n") || "") + "</p>" + (to ? "<a style='display:block;margin:200px 20px;font-size:32px' href='" + to.replace(/'/g, "%27") + "'>open</a>" : "") + "</body>"); }
  if (u.pathname === "/e2e-fixture") log("LOAD " + q.url);
  let f = join(root, normalize(u.pathname)); if (!existsSync(f) || statSync(f).isDirectory()) f = join(root, "index.html");
  r.setHeader("content-type", types[extname(f)] ?? "application/octet-stream"); r.end(f.endsWith(".html") ? readFileSync(f, "utf8").replace("<head>", () => "<head>" + probe) : readFileSync(f));
}).listen(4180);
const BASE = "http://127.0.0.1:4180";

let ws, nextId = 0; const waiting = new Map();
const cdp = (method, params = {}) => new Promise((done, fail) => { const id = ++nextId; waiting.set(id, done); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (waiting.delete(id)) fail(new Error("cdp timeout " + method)); }, 15000); });
async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      adb("forward", "tcp:9222", "localabstract:chrome_devtools_remote");
      const pages = (await (await fetch("http://127.0.0.1:9222/json")).json()).filter((p) => p.type === "page" && p.url.startsWith(BASE));
      if (pages[0]) { ws?.close(); ws = new WebSocket(pages[0].webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); waiting.delete(m.id); }; return; }
    } catch {}
    await sleep(1000);
  }
  throw new Error("no Chrome page to read");
}
const run = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
const start = (url) => sh(`am start -a android.intent.action.VIEW -d '${url}' -n com.android.chrome/com.google.android.apps.chrome.Main`);
const ready = async () => { for (let i = 0; i < 40; i++) { if (await run("document.readyState==='complete'&&!!document.body.innerText.trim()").catch(() => false)) break; await sleep(500); } await sleep(2500); };
const shot = (name) => writeFileSync(join(out, name + ".png"), adb("exec-out", "screencap", "-p"));

sh("echo '_ --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line");
sh("am set-debug-app --persistent com.android.chrome");
sh("settings put system screen_off_timeout 1800000");
sh("cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural || true");
sh("settings put secure show_ime_with_hard_keyboard 1");
await sleep(5000);
log("NAVMODE " + sh("settings get secure navigation_mode") + " (2 is gestures)");
sh("pm grant com.android.chrome android.permission.POST_NOTIFICATIONS || true");
adb("reverse", "tcp:4180", "tcp:4180");
log("ANDROID " + sh("getprop ro.build.version.release") + " " + sh("getprop ro.product.model") + " chrome " + sh("dumpsys package com.android.chrome | grep -m1 versionName"));
log("SCREEN " + sh("wm size") + " " + sh("wm density"));
const [W, H] = sh("wm size").match(/(\d+)x(\d+)/).slice(1).map(Number);
start(BASE + "/before.html?n=first"); await sleep(10000); start(BASE + "/before.html?n=first"); await sleep(6000); shot("000-first"); await connect(); await ready();
// Where the page sits on the screen: tap a known pixel and read where the page felt it.
const dpr = await run("devicePixelRatio");
sh(`input tap ${W / 2} ${H / 2}`); await sleep(1500);
const felt = await run("window.__touch");
if (!felt) throw new Error("calibration: no touch seen");
const dx = W / 2 - felt[0] * dpr, dy = H / 2 - felt[1] * dpr;
log(`CALIBRATE dpr ${dpr} page offset ${dx},${dy}`);
const px = (r) => [Math.round(dx + r.x * dpr), Math.round(dy + r.y * dpr)];
const find = async (q) => { for (let i = 0; i < 8; i++) { const r = await run(`__find(${JSON.stringify(q)})`); if (r) return r; await sleep(500); } return null; };
const swipe = (a, b, ms = 250) => sh(`input swipe ${Math.round(a[0] * W)} ${Math.round(a[1] * H)} ${Math.round(b[0] * W)} ${Math.round(b[1] * H)} ${ms}`);

for (const [i, s] of steps.entries()) {
  try {
    if (s.op === "go") { if ((await run("!!document.body").catch(() => null)) === null) { start(BASE + s.url); await sleep(3000); await connect(); } else await cdp("Page.navigate", { url: BASE + s.url }); await sleep(1000); await ready(); }
    else if (s.op === "tap") { const r = await find(s.q); if (r) { const [x, y] = px(r); sh(`input tap ${x} ${y}`); log(`TAP ${i} ${JSON.stringify(s.q)} size ${r.w}x${r.h}`); await sleep(3000); } else { log(`NOTFOUND ${i} ${JSON.stringify(s.q)}`); shot("notfound-" + i); } }
    else if (s.op === "until") { let ok = false; for (let k = 0; k < 14 && !ok; k++) { ok = !!(await run(`__find(${JSON.stringify(s.q)})`)); if (!ok) { swipe([0.5, s.dir === "up" ? 0.7 : 0.4], [0.5, s.dir === "up" ? 0.4 : 0.7], 400); await sleep(1500); } } if (!ok) log(`UNTIL-NOTFOUND ${i} ${JSON.stringify(s.q)}`); }
    else if (s.op === "swipe") { swipe(s.from, s.to, s.ms); await sleep(2000); }
    else if (s.op === "key") { sh("input keyevent " + s.key); await sleep(3000); }
    else if (s.op === "type") { sh(`input text '${s.text.replace(/ /g, "%s")}'`); await sleep(2000); }
    else if (s.op === "mark") await run("window.__mark='kept'");
    else if (s.op === "marked") log(`MARK ${s.name} page-not-reloaded=${(await run("window.__mark")) === "kept"}`);
    else if (s.op === "wait") await sleep(s.s * 1000);
    else if (s.op === "log") log(s.m);
    else if (s.op === "see") { shot(s.name); log(`STATE ${s.name} ${JSON.stringify(await run("window.__state&&__state()").catch((e) => String(e)))} keyboard=${/mInputShown=true/.test(sh("dumpsys input_method"))}`); }
  } catch (e) { log(`ERROR ${i} ${JSON.stringify(s)} ${e.message}`); await connect().catch((x) => log("RECONNECT failed " + x.message)); }
}
log("DONE"); process.exit(0);

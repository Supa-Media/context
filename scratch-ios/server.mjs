// Serves the made-up test console with a probe, so the UI test can find things and read the page (SUPA-409).
import { createServer } from "node:http"; import { readFileSync, existsSync, statSync } from "node:fs"; import { join, extname, normalize } from "node:path";
import { steps } from "./steps.mjs";
const root = process.argv[2]; const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const probe = `<script>(()=>{
let touch=null; addEventListener("touchstart",e=>{const t=e.touches[0];touch=[Math.round(t.clientX),Math.round(t.clientY)]},true);
const errors=[]; addEventListener("error",e=>errors.push(String(e.message).slice(0,160)));
const vv=()=>window.visualViewport;
const shown=(el)=>{const r=el.getBoundingClientRect();if(r.width<1||r.height<1)return null;const x=r.left+r.width/2,y=r.top+r.height/2;if(x<0||x>innerWidth||y<vv().offsetTop||y>vv().offsetTop+vv().height)return null;const h=document.elementFromPoint(x,y);return h&&(el===h||el.contains(h)||h.contains(el))?r:null};
const find=(q)=>{let all=[];if(q.testid)all=[...document.querySelectorAll('[data-testid="'+q.testid+'"]')];else if(q.label){const re=new RegExp(q.label);all=[...document.querySelectorAll("[aria-label]")].filter(e=>re.test(e.getAttribute("aria-label")))}else if(q.text){all=[...document.querySelectorAll("body *")].filter(e=>e.textContent.trim()===q.text&&![...e.children].some(c=>c.textContent.trim()===q.text))}const hit=all.map(e=>[e,shown(e)]).filter(p=>p[1]);const p=hit[q.last?hit.length-1:(q.nth||0)];return p?{x:p[1].left+p[1].width/2,y:p[1].top+p[1].height/2-vv().offsetTop,w:Math.round(p[1].width),h:Math.round(p[1].height)}:null};
const state=()=>{const inView=(sel)=>[...document.querySelectorAll(sel)].filter(e=>shown(e));
const small=inView('[role="button"],button,a[href],input,textarea,[role="tab"],[role="checkbox"]').map(e=>{const r=e.getBoundingClientRect();return{n:(e.getAttribute("aria-label")||e.textContent||"").trim().slice(0,30),w:Math.round(r.width),h:Math.round(r.height)}}).filter(t=>t.w<44||t.h<44);
const scrollers=[...document.querySelectorAll("body *")].filter(e=>e.scrollHeight>e.clientHeight+4&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)&&e.clientHeight>150&&shown(e)).map(e=>({id:e.closest("[data-testid]")?.dataset.testid,top:Math.round(e.scrollTop),max:e.scrollHeight-e.clientHeight}));
const sideways=[...document.querySelectorAll("body *")].filter(e=>e.scrollWidth>e.clientWidth+2&&/(auto|scroll)/.test(getComputedStyle(e).overflowX)&&shown(e)).map(e=>({id:e.closest("[data-testid]")?.dataset.testid,w:e.clientWidth,sw:e.scrollWidth}));
return{url:location.pathname.slice(1)+location.search,w:innerWidth,h:Math.round(vv().height),inner:innerHeight,overflowX:document.documentElement.scrollWidth-innerWidth,labels:inView("[aria-label]").map(e=>e.getAttribute("aria-label").slice(0,50)).slice(0,40),text:document.body.innerText.replace(/\\n+/g," / ").slice(0,300),scrollers,sideways,small:small.slice(0,25),mark:window.__mark||null,touch,errors}};
const run=(q)=>{if(q.k==="rect")return find(q);if(q.k==="state")return state();if(q.k==="mark"){window.__mark="kept";return true}if(q.k==="marked")return window.__mark==="kept";if(q.k==="go"){setTimeout(()=>{location.href=q.url},50);return true}return null};
let out=null; const tick=async()=>{try{const r=await(await fetch("/__tick",{method:"POST",body:JSON.stringify(out)})).json();out=null;if(r){let v=null;try{v=run(r.q)}catch(e){v={error:String(e)}}out={id:r.id,v}}}catch{}setTimeout(tick,150)};tick();})()</script>`;
process.on("uncaughtException", (e) => console.log("SERVER", String(e.message)));
process.on("unhandledRejection", (e) => console.log("SERVER", String(e?.message ?? e)));
let pending = null, nextId = 0;
createServer(async (q, r) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname === "/__tick") { let b = "", got = null; try { for await (const c of q) b += c; got = JSON.parse(b || "null"); } catch { return r.end(); } if (got && pending && got.id === pending.id) { pending.done(got.v); pending = null; } r.setHeader("content-type", "application/json"); const send = pending && !pending.sent; if (send) pending.sent = true; return r.end(JSON.stringify(send ? { id: pending.id, q: pending.q } : null)); }
  if (u.pathname === "/__ask") { const id = ++nextId; const v = await new Promise((done) => { pending = { id, q: JSON.parse(u.searchParams.get("q")), done }; setTimeout(() => done(null), 6000); }); return r.end(JSON.stringify(v ?? null)); }
  if (u.pathname === "/__steps") return r.end(JSON.stringify(steps));
  if (u.pathname === "/__log") { console.log(u.searchParams.get("m")); return r.end("ok"); }
  if (u.pathname === "/before.html") { console.log("LOAD " + q.url); const to = u.searchParams.get("to"); r.setHeader("content-type", "text/html"); return r.end('<!doctype html><head><meta name="viewport" content="width=device-width,initial-scale=1">' + probe + "</head><body style='min-height:100vh;margin:0'><p>page " + (u.searchParams.get("n") || "") + "</p>" + (to ? "<a style='display:block;margin:200px 20px;font-size:32px' href='" + to.replace(/'/g, "%27") + "'>open</a>" : "") + "</body>"); }
  if (u.pathname === "/e2e-fixture") console.log("LOAD " + q.url);
  let f = join(root, normalize(u.pathname)); if (!existsSync(f) || statSync(f).isDirectory()) f = join(root, "index.html");
  const html = f.endsWith(".html"); r.setHeader("content-type", types[extname(f)] ?? "application/octet-stream"); r.end(html ? readFileSync(f, "utf8").replace("<head>", () => "<head>" + probe) : readFileSync(f));
}).listen(4180);

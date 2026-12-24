// Serves the made-up test console, with a small script added that tells this server where the caret is.
import { createServer } from "node:http"; import { readFileSync, existsSync, statSync } from "node:fs"; import { join, extname, normalize } from "node:path";
const root = process.argv[2]; const seen = {}; const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const probe = `<script>(()=>{const run=new URLSearchParams(location.search).get("run");if(!run)return;const ev=[];for(const k of["touchstart","touchend","click","focusin"])addEventListener(k,e=>{const t=e.changedTouches&&e.changedTouches[0];ev.push(k+"@"+Math.round(performance.now())+(t?":"+Math.round(t.clientX)+","+Math.round(t.clientY):""))},true);
setInterval(()=>{const L=[...document.querySelectorAll(".cm-line")].filter(e=>e.textContent.trim().length>30&&!/^Context/.test(e.textContent)).map(e=>{const r=e.getBoundingClientRect();return[r.left,r.top,r.width,r.height]});const s=getSelection();const n=s.rangeCount?s.anchorNode:null;const l=n&&(n.nodeType===1?n:n.parentElement).closest(".cm-line");
fetch("/state?run="+run,{method:"POST",body:JSON.stringify({L,caret:l?l.textContent.slice(0,14):null,sel:s.toString().slice(0,20),editing:!!(document.activeElement&&document.activeElement.closest(".cm-content")),view:Math.round(visualViewport.height),inner:innerHeight,top:l?Math.round(l.getBoundingClientRect().top-visualViewport.offsetTop):null,ev})}).catch(()=>{})},400)})()</script>`;
createServer(async (q, r) => {
  const u = new URL(q.url, "http://x"); const g = (k) => u.searchParams.get(k); const s = seen[g("run")];
  if (u.pathname === "/state") { let b = ""; for await (const c of q) b += c; seen[g("run")] = JSON.parse(b); return r.end(); }
  if (u.pathname === "/spot") { const l = s?.L?.length > 1 && s.L[+g("para")]; return r.end(l ? `${l[0] + 120},${l[1] + Math.max(10, Math.min(l[3] - 10, l[3] * +g("down")))}` : ""); }
  if (u.pathname === "/done") { const want = ["Tenancy", "A shared"][+g("para")]; const { L, ...x } = s ?? {}; console.log("RESULT", g("run"), g("kind"), "para" + g("para"), "at", g("down"), !x.editing ? "NOT EDITING" : x.caret?.startsWith(want) ? "CARET KEPT" : "CARET ELSEWHERE", "keyboard", g("keys"), JSON.stringify(x)); return r.end("ok"); }
  if (u.pathname === "/say") { console.log("RESULT", g("run"), g("m")); return r.end(); }
  let f = join(root, normalize(u.pathname)); if (!existsSync(f) || statSync(f).isDirectory()) f = join(root, "index.html");
  const html = f.endsWith(".html"); r.setHeader("content-type", types[extname(f)] ?? "application/octet-stream"); r.end(html ? readFileSync(f, "utf8").replace("<head>", "<head>" + probe) : readFileSync(f));
}).listen(4180);

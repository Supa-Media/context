// Drives iOS Safari in the simulator over WebDriver, on the repository's made-up test console.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
mkdirSync("shots", { recursive: true });
const D = "http://127.0.0.1:4444", URL_ = "http://127.0.0.1:4173/e2e-fixture";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, body) => {
  const r = await fetch(D + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (j.value?.error) throw new Error(path + " " + j.value.error + " " + j.value.message);
  return j.value;
};
const made = await call("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": process.env.SIM } } });
const S = "/session/" + made.sessionId;
console.log("session", made.capabilities.browserVersion, JSON.stringify(made.capabilities["safari:deviceName"] ?? made.capabilities["safari:platformVersion"] ?? ""));
const js = (script, ...args) => call("POST", S + "/execute/sync", { script, args });
const shot = (n) => { execFileSync("xcrun", ["simctl", "io", process.env.SIM, "screenshot", `shots/${n}.png`], { stdio: "ignore" }); };
const until = async (what, script) => { for (let i = 0; i < 60; i++) { const v = await js(script).catch(() => null); if (v) return v; await wait(1000); } shot("timeout"); throw new Error("never: " + what); };
const tap = (x, y) => call("POST", S + "/actions", { actions: [{ type: "pointer", id: "f", parameters: { pointerType: "touch" }, actions: [{ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 60 }, { type: "pointerUp", button: 0 }] }] });
const state = () => js(`const s=getSelection();const n=s.rangeCount?s.anchorNode:null;const l=n&&(n.nodeType===1?n:n.parentElement).closest('.cm-line');const v=visualViewport;const b=document.querySelector('[data-testid="phone-back"]');
return {caret:l?l.textContent.slice(0,40):null,caretTop:l?Math.round(l.getBoundingClientRect().top-v.offsetTop):null,view:Math.round(v.height),inner:innerHeight,editing:!!document.activeElement?.closest?.('.cm-content'),back:b&&b.getAttribute('aria-label')}`);
await call("POST", S + "/url", { url: URL_ });
await until("the note", `return document.querySelectorAll('.cm-line').length>4`);
await wait(3000); shot("1-note"); console.log("open", JSON.stringify(await state()));
const lines = () => js(`return [...document.querySelectorAll('.cm-line')].map(e=>{const r=e.getBoundingClientRect();return {t:e.textContent.slice(0,40),top:Math.round(r.top),h:Math.round(r.height)}}).filter(l=>l.t.trim().length>12&&l.top>120&&l.top<innerHeight-60)`);
const all = await lines(); console.log("lines", JSON.stringify(all));

// Ways to tap, each timed by the page itself: a tap longer than about 400 ms is a long press to iOS.
const quick = (x, y) => call("POST", S + "/actions", { actions: [{ type: "pointer", id: "f", parameters: { pointerType: "touch" }, actions: [{ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }] });
const press = async (find) => { const e = await js("return " + find); await call("POST", S + "/element/" + Object.values(e)[0] + "/click", {}); };
const listen = () => js("window.__t=[];for(const k of ['touchstart','touchend','mousedown','click','contextmenu'])addEventListener(k,e=>window.__t.push(k+'@'+Math.round(performance.now())+(e.touches&&e.touches[0]?':'+Math.round(e.touches[0].clientX)+','+Math.round(e.touches[0].clientY):e.clientX?':'+Math.round(e.clientX)+','+Math.round(e.clientY):'')),true)");
const heard = () => js("return (window.__t||[]).join(' ')");
const PARAS = "[...document.querySelectorAll('.cm-line')].filter(e=>e.textContent.trim().length>30)";
for (const way of ["click", "quick"]) for (const which of [0, 1]) for (let n = 0; n < 3; n++) try {
  await call("POST", S + "/url", { url: URL_ });
  await until("the note", "return document.querySelectorAll('.cm-line').length>4");
  await wait(2000); await listen();
  const line = await js("const e=" + PARAS + ".filter(e=>!/^Context/.test(e.textContent))[" + which + "];const r=e.getBoundingClientRect();return {t:e.textContent.slice(0,40),top:Math.round(r.top),h:Math.round(r.height)}");
  if (way === "click") await press(PARAS + ".filter(e=>!/^Context/.test(e.textContent))[" + which + "]"); else await quick(120, line.top + 12);
  await wait(2200); const st = await state(); shot("t-" + way + which + n);
  console.log("TAP", way, which, n, "on", line.t.slice(0, 18), "->", JSON.stringify(st), st.caret === line.t ? "CARET KEPT" : "CARET ELSEWHERE", "|", await heard());
} catch (e) { console.log("TAP", way, which, n, "ERR", e.message.slice(0, 200)); }
// Search filters (context#1727)
try {
  await call("POST", S + "/url", { url: URL_ });
  await until("Back", "return !!document.querySelector('[data-testid=\"phone-back\"]')"); await wait(2000);
  for (let i = 0; i < 4 && await js("return !!document.querySelector('[data-testid=\"phone-back\"]')"); i++) { console.log("BACK", await js("return document.querySelector('[data-testid=\"phone-back\"]').getAttribute('aria-label')")); await press("document.querySelector('[data-testid=\"phone-back\"]')"); await wait(1500); }
  shot("s-home");
  await press("document.querySelector('[data-testid=\"notes-bar-search\"]')"); await until("filters", "return !!document.querySelector('[data-testid=\"search-filters\"]')"); await wait(1500);
  const row = () => js("const r=document.querySelector('[data-testid=\"search-filters\"]');return {w:innerWidth,x:Math.round(r.scrollLeft),b:[...r.querySelectorAll('[data-testid^=\"look-in-\"],[data-testid^=\"palette-scope-\"]')].map(e=>{const q=e.getBoundingClientRect();return e.dataset.testid+(e.getAttribute('aria-pressed')==='true'?'*':'')+' '+Math.round(q.left)+'-'+Math.round(q.right)+' h'+Math.round(q.height)})}");
  const type = (q) => js("const i=document.querySelector('[data-testid=\"palette-input\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,arguments[0]);i.dispatchEvent(new Event('input',{bubbles:true}))", q);
  console.log("ROW empty", JSON.stringify(await row())); shot("s-1empty");
  await type("notes"); await wait(2500); console.log("ROW typed", JSON.stringify(await row())); shot("s-2typed");
  await js("[...document.querySelectorAll('[data-testid^=\"palette-scope-\"]')].at(-1).click()"); await wait(2500); console.log("ROW picked", JSON.stringify(await row())); shot("s-3picked");
} catch (e) { console.log("ROW ERR", e.message.slice(0, 300)); shot("s-err"); }
await call("DELETE", S);

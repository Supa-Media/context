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
for (const [name, line] of [["first", all[0]], ["middle", all[Math.floor(all.length / 2)]], ["last", all.at(-1)]]) {
  await call("POST", S + "/url", { url: URL_ });
  await until("the note", `return document.querySelectorAll('.cm-line').length>4`);
  await wait(2500);
  await tap(60, line.top + Math.min(12, line.h / 2)); await wait(2500);
  const s = await state(); shot("2-tap-" + name);
  console.log(name, "tapped", JSON.stringify(line), "->", JSON.stringify(s), s.caret === line.t ? "CARET KEPT" : "CARET ELSEWHERE", s.view < s.inner - 100 ? "keyboard up" : "no keyboard seen", s.caretTop > 0 && s.caretTop < s.view ? "line visible" : "LINE HIDDEN");
}
await call("POST", S + "/url", { url: URL_ });
await until("Back", `return !!document.querySelector('[data-testid="phone-back"]')`); await wait(2500);
for (let i = 0; i < 4; i++) {
  const b = await js(`const b=document.querySelector('[data-testid="phone-back"]');if(!b)return null;const r=b.getBoundingClientRect();return {l:b.getAttribute('aria-label'),x:r.left+r.width/2,y:r.top+r.height/2,w:Math.round(r.width),h:Math.round(r.height)}`);
  if (!b) { console.log("no Back: at the top"); break; }
  console.log("back says", b.l, b.w + "x" + b.h); await tap(b.x, b.y); await wait(1800); shot("3-back-" + i);
}
await call("DELETE", S);

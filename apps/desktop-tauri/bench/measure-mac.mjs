#!/usr/bin/env node
// Launches each app several times on this Mac and prints what a person waits
// for: window, first paint, first words, and the memory it settles at.
//   node measure-mac.mjs <work dir> <runs> <arm>...
// Arms: electron, tauri (a release build with debug assertions, which is what
// lets it take marks.js), tauri-hosted (the same with no kept copy), tauri-web
// (the kept document, its scripts from https://context.lc through the console's
// service worker), tauri-cache (the same with no service worker, so WebKit's own
// disk cache answers), or a WebViewProbe mode. electron-plain and signed (the packaged app) are given
// nothing at all, and are timed from outside by Screen.swift. So are the three
// that are this branch's program inside the signed app's bundle: branch,
// branch-plain (WebKit's process started when it always was) and branch-look
// (opening on the last window's picture; look.js stands in for a signed-in page).
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { machineNow } from "./machine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [work, runsText, ...arms] = process.argv.slice(2);
const runs = Number(runsText);
const marks = readFileSync(join(here, "marks.js"), "utf8");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const processes = () =>
  execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" })
    .trim().split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, rss, comm]) => ({ pid: +pid, ppid: +ppid, rss: +rss, comm }));

/** The app's own processes: its children, and WebKit's helpers, which launchd starts. */
function family(root, before) {
  const all = processes();
  const mine = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of all) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); grew = true; }
  }
  for (const p of all) if (!before.has(p.pid) && /com\.apple\.WebKit\./.test(p.comm)) mine.add(p.pid);
  return all.filter((p) => mine.has(p.pid));
}

/** Activity Monitor's "Memory" figure, summed. */
function memory(list) {
  let footprint = 0;
  const parts = [];
  for (const p of list) {
    const text = execFileSync("sudo", ["footprint", String(p.pid)], { encoding: "utf8" });
    const found = text.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
    if (!found) throw new Error(`footprint said: ${text.slice(0, 300)}`);
    const mb = Number(found[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[found[2]];
    footprint += mb;
    parts.push([p.comm.split("/").pop(), Math.round(mb)]);
  }
  return { footprintMB: Math.round(footprint), rssMB: Math.round(list.reduce((sum, p) => sum + p.rss, 0) / 1024), parts };
}

async function overDebugger(port, deadline) {
  let target;
  while (!target) {
    if (Date.now() > deadline) throw new Error("no page appeared");
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === "page" && /context\.lc|^app:/.test(t.url));
    } catch { /* the port is not open yet */ }
    if (!target) await sleep(5);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m.result); };
  const send = (method, params = {}) => new Promise((done) => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method, params })); });
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: marks });
  await send("Runtime.evaluate", { expression: marks });
  const value = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
  while (!(await value("!!(window.__marks && window.__marks.words)"))) {
    if (Date.now() > deadline) break;
    await sleep(20);
  }
  await sleep(4000);
  return JSON.parse(await value("window.__report()"));
}

/** The one program inside an app bundle. */
const inside = (app) => join(work, app, "Contents/MacOS", execFileSync("defaults", ["read", join(work, app, "Contents/Info"), "CFBundleExecutable"], { encoding: "utf8" }).trim());

/** Records the screen around `start`, and gives what it saw with what `start` gave. */
async function onScreen(name, start) {
  const folder = join(work, "pictures", name);
  mkdirSync(folder, { recursive: true });
  const screen = spawn(join(work, "screen"), ["12", folder], { stdio: ["ignore", "pipe", "inherit"] });
  let said = "";
  screen.stdout.on("data", (d) => (said += d));
  const ended = new Promise((done) => screen.on("close", done));
  for (let i = 0; i < 500 && !said.includes("ready"); i += 1) await sleep(20);
  await sleep(700);
  const started = start();
  await ended;
  return { started, seen: JSON.parse(said.trim().split("\n").pop()) };
}

async function launchOutside(arm, n) {
  const before = new Set(processes().map((p) => p.pid));
  const data = join(work, `${arm}-data`);
  const rust = arm === "signed" || arm.startsWith("branch");
  const program = inside(arm === "signed" ? "Context Preview.app" : rust ? "Branch.app" : "Context.app");
  const env = { ...process.env };
  // Not packaged as far as it knows, so it would look for a developer's console.
  if (arm.startsWith("branch")) env.CONTEXT_DESKTOP_UI_URL = "https://context.lc/console";
  if (arm === "branch-plain") env.CONTEXT_DESKTOP_NO_HEAD_START = "1";
  if (arm === "branch-look") env.CONTEXT_DESKTOP_INIT_SCRIPT = join(here, "look.js");
  const args = rust ? ["--fake-signals", `--user-data-dir=${data}`] : [`--user-data-dir=${data}`];
  let child, watched = "";
  const { started, seen } = await onScreen(`${arm}-${n}`, () => {
    const at = Date.now();
    child = spawn(program, args, { stdio: "ignore", env });
    spawn(join(work, "windowwatch"), [String(child.pid)]).stdout.on("data", (d) => (watched += d));
    return at;
  });
  // The first launch keeps the console's files behind the page.
  if (n === 0) await sleep(15_000);
  const mem = memory(family(child.pid, before));
  // Turning to another program is when the app keeps its picture.
  if (arm === "branch-look") {
    execFileSync("open", ["-a", "TextEdit"]);
    await sleep(2000);
    // Its window would be in front of every launch after this one.
    execFileSync("pkill", ["-x", "TextEdit"]);
    await sleep(500);
    const picture = join(data, "offline/last-look");
    if (!existsSync(picture)) console.error(`${arm} ${n}: no picture was kept`);
    else if (n === 0) console.error(execFileSync("sh", ["-c", 'ls -l "$1"; tmutil isexcluded "$1"', "sh", picture], { encoding: "utf8" }).trim());
  }
  child.kill("SIGTERM");
  await sleep(1500);
  if (child.exitCode === null) child.kill("SIGKILL");
  await sleep(3000);
  const since = (t) => (t ? Math.round(t - started) : null);
  return { arm, n, window: since(Number(watched)), paint: since(seen.changed), words: since(seen.settled), ...mem, seen };
}

async function launch(arm, n) {
  const before = new Set(processes().map((p) => p.pid));
  const port = 9400 + n;
  const data = join(work, `${arm}-data`);
  if (arm === "tauri-hosted") rmSync(join(data, "mirror"), { recursive: true, force: true });
  const env = { ...process.env, CONTEXT_DESKTOP_UI_URL: "https://context.lc/console", CONTEXT_DESKTOP_INIT_SCRIPT: join(here, "marks.js") };
  if (arm === "tauri-web" || arm === "tauri-cache") env.CONTEXT_DESKTOP_CODE_FROM_WEB = "1";
  if (arm === "tauri-cache") {
    env.CONTEXT_DESKTOP_INIT_SCRIPT = join(work, "marks-no-worker.js");
    writeFileSync(env.CONTEXT_DESKTOP_INIT_SCRIPT, `ServiceWorkerContainer.prototype.register = () => new Promise(() => {});\n${marks}`);
  }
  const command = arm.startsWith("tauri")
    ? [inside("Branch.app"), ["--fake-signals", `--user-data-dir=${data}`]]
    : arm === "electron"
    ? [join(work, "Context.app/Contents/MacOS/Context"), [`--remote-debugging-port=${port}`, `--user-data-dir=${join(work, "electron-profile")}`]]
    : [join(work, "probe"), [arm, join(work, "console"), join(here, "marks.js"), "4", "--hold"]];
  const started = Date.now();
  const child = spawn(...command, { stdio: ["pipe", "pipe", "inherit"], env });
  const watch = spawn(join(work, "windowwatch"), [String(child.pid)]);
  let watched = "";
  watch.stdout.on("data", (d) => (watched += d));
  let page;
  if (arm === "electron") page = await overDebugger(port, started + 45_000);
  else {
    let text = "";
    page = await new Promise((done, failed) => {
      child.stdout.on("data", (d) => { text += d; if (/"page":.*\n/.test(text)) { const said = JSON.parse(text.split("\n").find((line) => line.includes('"page":'))); done({ ...said.page, probeWindow: said.window, picture: said.picture }); }; });
      setTimeout(() => failed(new Error(`${arm} said nothing`)), 45_000).unref();
    });
  }
  // The probe rests before it answers; the app answers at once, then fetches a newer console behind the page.
  if (arm.startsWith("tauri")) await sleep(n === 0 ? 20_000 : 5000);
  const mem = memory(family(child.pid, before));
  child.kill("SIGTERM");
  await sleep(1500);
  if (child.exitCode === null) child.kill("SIGKILL");
  // Long enough for WebKit's helpers to be gone, so the next launch is not slowed by this one.
  await sleep(4000);
  const since = (t) => (t ? Math.round(t - started) : null);
  return { arm, n, window: since(Number(watched)), navigation: since(page?.navStart), paint: since(page?.fcp), words: since(page?.words), picture: page?.picture ?? false, ...mem, page };
}

const all = [];
for (let n = 0; n < runs; n += 1) {
  // Interleaved, so a slow minute on the machine falls on every arm alike.
  for (const arm of arms) {
    if (n === 0 && arm === "electron") rmSync(join(work, "electron-profile"), { recursive: true, force: true });
    try {
      const machine = machineNow();
      await sleep(1000);
      const result = await (/^(signed|electron-plain|branch.*)$/.test(arm) ? launchOutside : launch)(arm, n);
      result.machine = machine;
      all.push(result);
      console.error(JSON.stringify(result));
    } catch (error) {
      console.error(`${arm} run ${n}: ${error.message}`);
    }
  }
}
writeFileSync(join(work, "launches.json"), JSON.stringify(all, null, 2));
const spread = (list) => { const s = list.filter((v) => v !== null).sort((a, b) => a - b); return s.length ? `${s[0]} to ${s.at(-1)}` : ""; };
const median = (list) => { const s = list.filter((v) => v !== null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
console.log("| App | Launch | Window ms | First paint ms | First words ms | Memory MB | Runs | Words, spread |\n|---|---|---|---|---|---|---|---|");
for (const arm of arms) {
  for (const [name, pick] of [["first", (r) => r.n === 0], ["later", (r) => r.n > 0]]) {
    const rows = all.filter((r) => r.arm === arm && pick(r));
    if (rows.length) console.log(`| ${arm} | ${name} | ${["window", "paint", "words", "footprintMB"].map((k) => median(rows.map((r) => r[k]))).join(" | ")} | ${rows.length} | ${spread(rows.map((r) => r.words))} |`);
  }
}

#!/usr/bin/env node
// Says where a launch spends its time: call stacks of the app and of the page's
// process every millisecond for three seconds, and WebKit's own log beside them.
//   node where.mjs <work dir> <name> <times> <program> [argument...]
// Writes <work>/where/<name>-<n>.{app,page}.txt and .log, and prints the times.
// WHERE_PAGE=1 opens a one-line page from a server here, says when its script
// ran, and samples nothing: for finding what a slow launch waits for.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { machineNow } from "./machine.mjs";

const [work, name, times, program, ...args] = process.argv.slice(2);
const folder = join(work, "where");
mkdirSync(folder, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const quiet = Boolean(process.env.WHERE_PAGE);
let ran = null;
let started;
let asked = [];
const env = { ...process.env };
if (quiet) {
  const server = createServer((request, response) => {
    asked.push(`${Date.now() - started} ${request.url}`);
    if (request.url === "/ran") ran ??= Date.now();
    const script = request.url === "/page.js";
    response.writeHead(200, { "content-type": script ? "text/javascript" : "text/html; charset=utf-8", "cache-control": "must-revalidate, private, max-age=0" });
    response.end(script ? 'fetch("/ran")' : '<!doctype html><html><head><title>Page</title></head><body><div id="root"><p>A page.</p></div><script src="/page.js"></script></body></html>');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  env.CONTEXT_DESKTOP_UI_URL = `http://127.0.0.1:${server.address().port}/`;
}

for (let n = 0; n < Number(times); n += 1) {
  const file = (kind) => join(folder, `${name}-${n}.${kind}`);
  const sample = (process, kind) =>
    spawn("sudo", ["sample", process, "3", "1", "-wait", "-mayDie", "-fullPaths", "-file", file(`${kind}.txt`)], { stdio: "ignore" });
  // Every other launch goes without, because sampling slows what it watches.
  const watchers = n % 2 === 0 && !quiet ? [sample(basename(program), "app"), sample("com.apple.WebKit.WebContent", "page")] : [];
  await sleep(1500);
  const machine = quiet ? machineNow() : null;
  if (quiet) await sleep(1000);
  ran = null;
  asked = [];
  started = new Date();
  const app = spawn(program, args, { stdio: "ignore", env });
  // Not waited for in one go: the page's server answers from this same thread.
  const window = await new Promise((done) => {
    let said = "";
    const watch = spawn(join(work, "windowwatch"), [String(app.pid)]);
    watch.stdout.on("data", (data) => (said += data));
    watch.on("close", () => done(said));
  });
  await sleep(6000);
  app.kill("SIGTERM");
  for (const watcher of watchers) if (watcher.exitCode === null) await new Promise((done) => { watcher.on("close", done); setTimeout(done, 20_000); });
  const seconds = Math.ceil((Date.now() - started) / 1000) + 1;
  const predicate = `process == "${basename(program)}" OR process == "com.apple.WebKit.WebContent" OR process == "com.apple.WebKit.Networking" OR (process == "WindowServer" AND eventMessage CONTAINS "${app.pid}") OR process == "syspolicyd" OR process BEGINSWITH "XProtect" OR (process == "runningboardd" AND eventMessage CONTAINS "WebContent")`;
  const log = execFileSync("sudo", ["log", "show", "--last", `${seconds}s`, "--info", "--debug", "--signpost", "--style", "compact", "--predicate", predicate], { encoding: "utf8", maxBuffer: 1 << 29 });
  writeFileSync(file("log"), `# started ${started.toISOString()} window ${Math.round(Number(window) - started)} ms\n${log}`);
  console.log(`${name} ${n}: window at ${Math.round(Number(window) - started)} ms, ${quiet ? `page at ${ran && ran - started} ms (${asked.join(", ")}), machine ${JSON.stringify(machine)}, ` : ""}${log.split("\n").length} log lines`);
  await sleep(3000);
}

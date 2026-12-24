#!/usr/bin/env node
// Says where a launch spends its time: call stacks of the app and of the page's
// process every millisecond for three seconds, and WebKit's own log beside them.
//   node where.mjs <work dir> <name> <times> <program> [argument...]
// Writes <work>/where/<name>-<n>.{app,page}.txt and .log, and prints the times.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const [work, name, times, program, ...args] = process.argv.slice(2);
const folder = join(work, "where");
mkdirSync(folder, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

for (let n = 0; n < Number(times); n += 1) {
  const file = (kind) => join(folder, `${name}-${n}.${kind}`);
  const sample = (process, kind) =>
    spawn("sudo", ["sample", process, "3", "1", "-wait", "-mayDie", "-fullPaths", "-file", file(`${kind}.txt`)], { stdio: "ignore" });
  // Every other launch goes without, because sampling slows what it watches.
  const watchers = n % 2 === 0 ? [sample(basename(program), "app"), sample("com.apple.WebKit.WebContent", "page")] : [];
  await sleep(1500);
  const started = new Date();
  const app = spawn(program, args, { stdio: "ignore" });
  const window = spawnSync(join(work, "windowwatch"), [String(app.pid)], { encoding: "utf8" }).stdout;
  await sleep(6000);
  app.kill("SIGTERM");
  for (const watcher of watchers) if (watcher.exitCode === null) await new Promise((done) => { watcher.on("close", done); setTimeout(done, 20_000); });
  const seconds = Math.ceil((Date.now() - started) / 1000) + 1;
  const predicate = `process == "${basename(program)}" OR process == "com.apple.WebKit.WebContent" OR process == "com.apple.WebKit.Networking" OR (process == "WindowServer" AND eventMessage CONTAINS "${app.pid}") OR (process == "runningboardd" AND eventMessage CONTAINS "WebContent")`;
  const log = execFileSync("sudo", ["log", "show", "--last", `${seconds}s`, "--info", "--debug", "--signpost", "--style", "compact", "--predicate", predicate], { encoding: "utf8", maxBuffer: 1 << 29 });
  writeFileSync(file("log"), `# started ${started.toISOString()} window ${Math.round(Number(window) - started)} ms\n${log}`);
  console.log(`${name} ${n}: window at ${Math.round(Number(window) - started)} ms, ${log.split("\n").length} log lines`);
  await sleep(3000);
}

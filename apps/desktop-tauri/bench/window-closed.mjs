#!/usr/bin/env node
// What the app holds with its window open, and after the window is closed.
//   node window-closed.mjs <folder with Branch.app and page/>
// Exits 1 when the page's process is still there after the page was let go.
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";

const work = process.argv[2];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const processes = () =>
  execFileSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" }).trim().split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, name]) => ({ pid: Number(pid), name: name.split("/").pop() }));
const before = new Set(processes().map((p) => p.pid));

/** Activity Monitor's figure for the app and WebKit's helpers that came with it. */
function held(root) {
  return processes()
    .filter((p) => p.pid === root || (!before.has(p.pid) && p.name.startsWith("com.apple.WebKit.")))
    .flatMap((p) => {
      let text;
      try {
        text = execFileSync("sudo", ["footprint", String(p.pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        return []; // It ended since the list was made.
      }
      const [, size, unit] = text.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
      return { name: p.name, mb: Math.round(Number(size) * { KB: 1 / 1024, MB: 1, GB: 1024 }[unit]) };
    });
}
const say = (when, list) =>
  console.log(`- ${when}: ${list.reduce((sum, p) => sum + p.mb, 0)} MB (${list.map((p) => `${p.name} ${p.mb}`).join(", ")})`);

const plist = join(work, "Branch.app/Contents/Info");
const program = join(work, "Branch.app/Contents/MacOS", execFileSync("defaults", ["read", plist, "CFBundleExecutable"], { encoding: "utf8" }).trim());
const launch = (more) =>
  spawn(program, ["--fake-signals", `--user-data-dir=${join(work, "data")}`], {
    // A build that takes these also starts at a local address unless told otherwise.
    env: { ...process.env, CONTEXT_DESKTOP_UI_URL: "https://context.lc/console", CONTEXT_DESKTOP_CODE_FROM: join(work, "page"), ...more },
    stdio: ["ignore", "inherit", "inherit"],
  });

// The first launch shows the live page and keeps the folder's for the next.
const first = launch({});
await sleep(20_000);
first.kill();
await sleep(3_000);
const app = launch({ CONTEXT_DESKTOP_CLOSE_MS: "20000", CONTEXT_DESKTOP_REST_MS: "3000", CONTEXT_DESKTOP_LOOK_IN_MS: "60000" });
await sleep(17_000);
const open = held(app.pid);
say("window open", open);
await sleep(16_000);
say("window closed", held(app.pid));
// WebKit takes a moment to end what it no longer needs.
await sleep(30_000);
const after = held(app.pid);
say("half a minute later", after);
// Then it is built again unseen, for the day's meetings, and goes again.
await sleep(32_000);
const looking = held(app.pid);
say("looking in", looking);
await sleep(35_000);
const again = held(app.pid);
say("gone again", again);
app.kill();
const hasPage = (list) => list.some((p) => p.name === "com.apple.WebKit.WebContent");
if (!hasPage(looking)) {
  console.log("- the page was not built again");
  process.exitCode = 1;
}
// A page this small never drew the console, and says nothing about closing it.
if (!open.some((p) => p.name === "com.apple.WebKit.WebContent" && p.mb > 60)) {
  console.log("- the page never came up");
  process.exitCode = 1;
}
if (hasPage(after) || hasPage(again)) {
  console.log("- the page's process is still there");
  process.exitCode = 1;
}

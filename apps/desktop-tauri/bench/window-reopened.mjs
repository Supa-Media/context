#!/usr/bin/env node
// Closes the window, lets its page go, opens it again, and looks for a dark frame.
//   node window-reopened.mjs <folder with Branch.app, page/, screen and windowwatch>
// The Mac has to be in light mode. Exits 1 on a dark frame, and also when it
// could not look: a check that saw nothing has not passed.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { judge } from "./reopened.mjs";

const work = process.argv[2];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const plist = join(work, "Branch.app/Contents/Info");
const program = join(work, "Branch.app/Contents/MacOS", execFileSync("defaults", ["read", plist, "CFBundleExecutable"], { encoding: "utf8" }).trim());
const launch = (more) =>
  spawn(program, ["--fake-signals", `--user-data-dir=${join(work, "reopened-data")}`], {
    env: { ...process.env, CONTEXT_DESKTOP_UI_URL: "https://context.lc/console", CONTEXT_DESKTOP_CODE_FROM: join(work, "page"), ...more },
    stdio: ["ignore", "ignore", "inherit"],
  });
/** What a helper says, whole, when it ends. */
function heard(command, args) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"] });
  let text = "";
  child.stdout.on("data", (chunk) => (text += chunk));
  return new Promise((done) => child.on("exit", () => done(text.trim())));
}

// The first launch keeps the page's files for the next.
const first = launch({});
await sleep(20_000);
first.kill();
await sleep(3_000);
const app = launch({ CONTEXT_DESKTOP_CLOSE_MS: "15000", CONTEXT_DESKTOP_REST_MS: "3000", CONTEXT_DESKTOP_LOOK_IN_MS: "600000" });
await sleep(30_000);

const pictures = join(work, "reopened");
mkdirSync(pictures, { recursive: true });
const recording = heard(join(work, "screen"), ["14", pictures]);
await sleep(3_000);
const appearing = heard(join(work, "windowwatch"), [String(app.pid)]);
// Starting the app again is how a person opens the window of one that is running.
launch({});
const shown = Number(await appearing);
const { middles = [], how } = JSON.parse((await recording).split("\n").pop());
app.kill();

const { took, problems } = judge(shown, middles);
const told = middles.map(([at, middle]) => `${Math.round(at - shown)} ms: ${middle}`).join(", ");
console.log(`- reopened: light ${took} ms after the window came back (${how}; how light the middle was, of 255: ${told})`);
for (const problem of problems) console.log(`- ${problem}`);
process.exitCode = problems.length ? 1 : 0;

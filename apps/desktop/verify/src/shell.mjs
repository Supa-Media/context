/**
 * Starting and stopping a shell, whichever one it is.
 *
 * A shell is a command. Nothing here knows Electron from Tauri beyond the
 * default command line, so both answer exactly the same questions.
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = fileURLToPath(new URL("../../", import.meta.url));

export function shellFrom({ app, electron, args = [] }) {
  if (electron) {
    const entry = join(DESKTOP, "dist/main/index.cjs");
    if (!existsSync(entry)) throw new Error(`${entry} is not built`);
    return { name: "Electron", command: createRequire(join(DESKTOP, "package.json"))("electron"), args: [entry, ...args], bundle: null, source: true };
  }
  const path = resolve(app ?? "");
  if (!app || !existsSync(path)) throw new Error(`no app at ${path}`);
  if (!path.endsWith(".app")) return { name: basename(path), command: path, args, bundle: null };
  return { name: basename(path), command: executableOf(path), args, bundle: path };
}

export function identifierOf(bundle) {
  return execFileSync("plutil", ["-extract", "CFBundleIdentifier", "raw", join(bundle, "Contents/Info.plist")], { encoding: "utf8" }).trim();
}

/** The bundle's own executable, asked of the bundle and not guessed from its name. */
export function executableOf(bundle) {
  const plist = readFileSync(join(bundle, "Contents/Info.plist"), "utf8");
  const name = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
  if (name === undefined) throw new Error(`${bundle} names no executable`);
  return join(bundle, "Contents/MacOS", name);
}

/** `installed` starts it as a person's own copy, with nothing pretended. Only with a home folder made for it. */
export function launch(shell, { profile, url, flags = [], env = {}, installed = false }) {
  const startedAtMs = Date.now();
  const environment = { ...process.env, ELECTRON_ENABLE_LOGGING: "1", ...(url ? { CONTEXT_DESKTOP_UI_URL: url } : {}), ...env };
  // Inherited, this turns Electron into plain Node and proves nothing.
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(shell.command, [...shell.args, ...(installed ? [] : ["--fake-signals"]), ...(profile ? [`--user-data-dir=${profile}`] : []), ...flags], {
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const running = { pid: child.pid, startedAtMs, output: "", code: undefined, signal: null };
  child.stdout.on("data", (chunk) => (running.output += chunk));
  child.stderr.on("data", (chunk) => (running.output += chunk));
  running.ended = new Promise((resolve) => {
    child.on("error", (error) => {
      running.output += error.message;
      running.code = null;
      resolve(running);
    });
    child.on("close", (code, signal) => {
      running.code = code;
      running.signal = signal;
      resolve(running);
    });
  });
  running.stop = async (signal = "SIGTERM") => {
    if (running.code !== undefined) return running;
    child.kill(signal);
    const ended = await within(running.ended, 5_000);
    if (ended === null) {
      killGroup(child.pid);
      await within(running.ended, 5_000);
    }
    return running;
  };
  return running;
}

/** The child leads its own group, so its helpers go with it. */
function killGroup(pid) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/**
 * Start a Mac app the way Finder does. macOS holds an app started by a script to
 * the script's permissions, so one that is to record has to be opened. With no
 * profile and no page it is the app exactly as installed.
 */
export function openApp(shell, { profile, url } = {}) {
  const running = launch({ command: "open", args: ["-W", "-n", ...(url ? ["--env", `CONTEXT_DESKTOP_UI_URL=${url}`] : []), shell.bundle, "--args", ...shell.args] }, { profile, installed: true });
  const stopOpen = running.stop;
  running.stop = async (signal) => {
    try {
      execFileSync("pkill", ["-f", profile ? `Contents/MacOS/.*--user-data-dir=${profile}` : `${shell.bundle}/Contents/MacOS/`]);
      await within(running.ended, 5_000);
    } catch {
      // It has already ended.
    }
    return stopOpen(signal);
  };
  return running;
}

export async function within(promise, limitMs) {
  let timer;
  const limit = new Promise((resolve) => (timer = setTimeout(() => resolve(null), limitMs)));
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export function smokeReport(output) {
  const line = output.split("\n").find((each) => each.includes("[smoke] {"));
  try {
    return line === undefined ? null : JSON.parse(line.slice(line.indexOf("{")));
  } catch {
    return null;
  }
}

/** Bytes on disk, links not followed. */
export function sizeOf(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
}

function processTable() {
  return execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, pid, parent, rss, name]) => ({ pid: Number(pid), parent: Number(parent), rssKb: Number(rss), name }));
}

export function webkitHelpers() {
  return new Set(processTable().filter((each) => /WebKit/i.test(each.name)).map((each) => each.pid));
}

/** What Activity Monitor shows, per process: shared pages are counted once. */
function footprints() {
  const table = execFileSync("top", ["-l", "1", "-stats", "pid,mem"], { encoding: "utf8" });
  const unit = { B: 1 / 1024, K: 1, M: 1024, G: 1024 * 1024 };
  const found = new Map();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\*?\s+(\d+(?:\.\d+)?)([BKMG])/.exec(line);
    if (match) found.set(Number(match[1]), Number(match[2]) * unit[match[3]]);
  }
  return found;
}

/**
 * Memory of the app and every process it caused.
 *
 * On macOS WebKit's helpers are started by launchd and are nobody's children,
 * so a Tauri app measured by its process tree looks many times smaller than it
 * is. Helpers that were not there before the launch are counted as its own.
 */
export function memoryOf(pid, helpersBefore) {
  const table = processTable();
  const mine = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const each of table) {
      if (!mine.has(each.pid) && mine.has(each.parent)) {
        mine.add(each.pid);
        grew = true;
      }
    }
  }
  for (const each of table) if (/WebKit/i.test(each.name) && !helpersBefore.has(each.pid)) mine.add(each.pid);
  const counted = table.filter((each) => mine.has(each.pid));
  const kb = process.platform === "darwin" ? footprints() : new Map(counted.map((each) => [each.pid, each.rssKb]));
  return { mb: Math.round(counted.reduce((sum, each) => sum + (kb.get(each.pid) ?? 0), 0) / 1024), processes: counted.length };
}

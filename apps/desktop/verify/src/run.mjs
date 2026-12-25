#!/usr/bin/env node
/**
 * Run one shell through every check and write down what happened.
 *
 *   pnpm --filter @context/desktop verify --electron
 *   pnpm --filter @context/desktop verify --app path/to/Context.app --out result.json
 *
 * `--from-electron`, on Linux with a release build, also moves a person from
 * the Electron app to this shell. `--runs N` sets how many
 * launches are timed, and `--beside another.app` times that one in turn with it.
 * `--sound` says a meeting can be recorded here, as under
 * `linux-desk.sh` or after `mac-desk.sh`. `--messages` checks
 * that this Mac app leaves Messages alone, and with `--reads` that Context
 * Preview is caught reading them. `--name` is what the app calls itself to the page: the
 * released Electron app says "@context/desktop", its replacement "context-desktop".
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { newMeetingId } from "@context/meetings";
import * as judge from "./judge.mjs";
import { channelsOf, Gateway, kindsOf } from "./gateway.mjs";
import { Origin, probeBundle } from "./server.mjs";
import { launch, memoryOf, openApp, shellFrom, sizeOf, smokeReport, webkitHelpers, within } from "./shell.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback = null) => (flag(name) ? argv[argv.indexOf(name) + 1] : fallback);
const extra = argv.flatMap((each, index) => (each === "--shell-arg" ? [argv[index + 1]] : []));

const shell = shellFrom({ app: option("--app"), electron: flag("--electron"), args: extra });
const beside = option("--beside") ? shellFrom({ app: option("--beside"), electron: false, args: extra }) : null;
const runs = Number(option("--runs", "5"));
const script = await probeBundle();

const rows = [];
const profiles = [];

function profile() {
  const path = mkdtempSync(join(tmpdir(), "desktop-verify-"));
  profiles.push(path);
  return path;
}

function filesNamed(folder, name) {
  const path = (entry) => ({ path: join(entry.parentPath, entry.name) });
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.name === name).map(path);
}

/** Every file the shell wrote, as text a leaked credential would be found in. */
function smallFiles(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({ name: entry.name, text: readFileSync(join(entry.parentPath, entry.name), "latin1") }));
}

/**
 * One check's own pair of origins and the ways to use them.
 *
 * Nothing is shared between checks, so several run at once and an offline
 * check can take its server away without another one noticing.
 */
async function bench() {
  const home = await new Origin(script).start();
  const stranger = await new Origin(script).start();
  const say = [];

  function page(scenario, more = {}) {
    const query = new URLSearchParams({ scenario, foreign: stranger.url, collector: home.url, meeting: newMeetingId(), ...more });
    return `${home.url}/?${query}`;
  }

  /** Launch on a page, wait for its report, stop. */
  async function visit(scenario, { on = profile(), more, reports = [scenario], signal, limitMs, with: using = shell, as = { profile: on } } = {}) {
    home.forget();
    const running = launch(using, { ...as, url: page(scenario, more) });
    const seen = {};
    for (const kind of reports) {
      const answer = await Promise.race([home.report(kind, limitMs), running.ended.then(() => home.reports.find((each) => each.kind === kind) ?? null)]);
      seen[kind] = answer?.body ?? null;
      if (answer === null) {
        say.push(`      no "${kind}" report; the shell said: ${running.output.trim().slice(-600) || "nothing"}`);
        break;
      }
    }
    const all = [...home.reports];
    await running.stop(signal);
    return { seen, all, running };
  }

  async function smoke(flags, { on = profile(), url }) {
    const running = launch(shell, { profile: on, url, flags });
    const ended = await within(running.ended, 75_000);
    if (ended === null) await running.stop("SIGKILL");
    return { code: ended === null ? null : running.code, report: smokeReport(running.output), elapsedMs: Date.now() - running.startedAtMs, output: running.output };
  }

  return { home, stranger, page, visit, smoke, say, close: () => Promise.all([home.stop(), stranger.stop()]) };
}

const checks = {
  async launch({ page, smoke, note, say }) {
    const url = page("ready");
    const result = await smoke(["--smoke"], { url });
    note(judge.judgeSmoke({ ...result, expectedUrl: url }));
    if (result.report === null) say.push(result.output.trim().slice(-1_500));
    if (process.platform === "darwin") note(judge.judgeDock(result.report));
  },
  async bridge({ visit, note }) {
    const { seen } = await visit("bridge", { limitMs: 60_000 });
    note(judge.judgeBridge(seen.bridge, { name: shell.source ? null : option("--name", "context-desktop") }));
    if (process.platform === "darwin") note(judge.judgeSpelling(seen.bridge));
  },
  async recording({ visit, note }) {
    const { seen } = await visit("record");
    note(judge.judgeCaptureRefused(seen.record));
  },
  async isolation({ stranger, visit, note }) {
    const kinds = ["attack-top", "permissions", "attack-frame-same", "attack-frame-foreign", "still-here"];
    const { seen, all } = await visit("attack", { reports: kinds, limitMs: 60_000 });
    note(judge.judgeAttack("the console page", seen["attack-top"], { bridge: true }));
    note(judge.judgeAttack("a frame inside the page", seen["attack-frame-same"], { bridge: false }));
    note(judge.judgeAttack("another site's frame", seen["attack-frame-foreign"], { bridge: false, requested: stranger.requests.some((each) => each.includes("scenario=frame")) }));
    note(judge.judgePermissions(seen.permissions));
    const escapes = all.filter((each) => each.kind === "escaped").map((each) => each.body);
    note(judge.judgeNavigation({ escapes, stillHere: seen["still-here"] ?? null }));
  },
  /** Runs by itself: a press goes to whichever window is on top. */
  async press({ home, page, note }) {
    if (process.platform !== "darwin") return;
    const running = launch(shell, { profile: profile(), url: page("press") });
    let landed = (await home.report("press-here")) === null ? null : false;
    // The first press may only bring the window forward.
    for (let tries = 0; landed === false && tries < 5; tries += 1) {
      spawnSync("swift", [fileURLToPath(new URL("./press.swift", import.meta.url)), String(running.pid)], { timeout: 60_000 });
      landed = (await home.report("pressing", 3_000)) !== null;
    }
    const answer = landed ? await home.report("pressed", 10_000) : null;
    note(judge.judgePress({ landed: landed === true, answer: answer?.body ?? null, running: running.code === undefined }));
    await running.stop();
  },
  async address({ smoke, note }) {
    for (const url of ["http://example.com/", "file:///etc/passwd", "not a url"]) {
      const result = await smoke(["--smoke"], { url });
      note([{ id: `launch: refuses to open ${url}`, ok: result.code !== 0 && result.code !== null, detail: `exit ${result.code}` }]);
    }
  },
  async restart({ visit, note }) {
    for (const [how, signal] of [["quitting", "SIGTERM"], ["a crash", "SIGKILL"]]) {
      const on = profile();
      const mark = `m${Date.now()}`;
      const { seen: first } = await visit("write", { on, more: { mark }, reports: ["written"], signal });
      const { seen: second } = await visit("read", { on });
      note(judge.judgeRestart({ written: first.written, read: second.read, mark, how, crashed: signal === "SIGKILL" }));
    }
  },
  async connect({ home, visit, note, say }) {
    const gateway = await new Gateway(home.url).start();
    const meetings = [newMeetingId(), newMeetingId(), newMeetingId()];
    const on = profile();
    // Settings the Electron app would have written, so this also proves they are read.
    writeFileSync(join(on, "settings.json"), JSON.stringify({ version: 1, gatewayEndpoint: gateway.endpoint, transcription: "cloud", messagesBackup: false }));
    const { seen, all } = await visit("connect", { on, more: { gateway: gateway.url, meetings: meetings.join(",") }, reports: ["connecting", "connected"] });
    for (const each of all.filter((one) => one.kind === "connect-error")) say.push(`      the shell said: ${each.body}`);
    note(judge.judgeConnect({ ...seen, gateway, meetings, files: smallFiles(on) }));
    await gateway.stop();
  },
  /**
   * Words spoken offline must still reach the note, so the page has to hear
   * that they are waiting. `--sound` says this machine plays something
   * into its own microphone, and may record: `linux-desk.sh` or `mac-desk.sh`.
   */
  async offlineMeeting({ home, page, note, say }) {
    if (!flag("--sound")) return;
    const gateway = await new Gateway(home.url).start();
    const meeting = newMeetingId();
    const on = profile();
    writeFileSync(join(on, "settings.json"), JSON.stringify({ version: 1, gatewayEndpoint: gateway.endpoint, transcription: "cloud", messagesBackup: false }));
    // Not `--fake-signals`, which keeps secrets in memory: audio is only kept where it can be sealed.
    const start = shell.bundle ? openApp : launch;
    const running = start(shell, { profile: on, url: page("offline-meeting", { gateway: gateway.url, meeting }), installed: true });
    const ended = await home.report("offline-ended", 90_000);
    if (ended === null) say.push(`      no report; the shell said: ${running.output.trim().slice(-600) || "nothing"}`);
    const early = kindsOf(gateway, meeting);
    gateway.deaf = false;
    // What waits is tried again every thirty seconds.
    for (let waited = 0; waited < 90 && !kindsOf(gateway, meeting).includes("finalize"); waited += 1) await new Promise((resolve) => setTimeout(resolve, 1_000));
    note(judge.judgeOfflineMeeting({ ended: ended?.body ?? null, early, sent: kindsOf(gateway, meeting), heard: channelsOf(gateway, meeting) }));
    await running.stop();
    await gateway.stop();
  },
  /**
   * With `--messages`: the setting is on, as somebody coming from the Electron
   * app has it, and still nothing reads Messages. Only on a throwaway Mac: it
   * starts the app as a person's own copy. Twice, because a build may read them
   * only as installed: once exactly so, and once connected to a stand-in.
   */
  async messages({ home, page, note, say }) {
    if (!flag("--messages")) return;
    if (!process.env.CI || process.platform !== "darwin" || !shell.bundle) throw new Error("--messages checks a Mac bundle, in CI only");
    const texts = join(homedir(), "Library/Messages");
    mkdirSync(texts, { recursive: true });
    if (!existsSync(join(texts, "chat.db"))) writeFileSync(join(texts, "chat.db"), "");
    const gateway = await new Gateway(home.url).start();
    const on = profile();
    writeFileSync(join(on, "settings.json"), JSON.stringify({ version: 1, gatewayEndpoint: gateway.endpoint, transcription: "cloud", messagesBackup: true }));
    const watching = spawn("sudo", ["-n", "eslogger", "open"], { stdio: ["ignore", "pipe", "inherit"] });
    const opened = [];
    // The whole Mac's files go by, thousands a second.
    createInterface({ input: watching.stdout }).on("line", (line) => line.includes(basename(shell.bundle)) && opened.push(line));
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    // It looks at Messages by itself, connected or not, every ten seconds.
    const installed = openApp(shell);
    await new Promise((resolve) => setTimeout(resolve, 25_000));
    const stayed = installed.code === undefined;
    await installed.stop();
    const between = Date.now();
    const running = openApp(shell, { profile: on, url: page("messages", { gateway: gateway.url }) });
    const seen = await home.report("messages", 90_000);
    if (seen === null) say.push(`      no report; the shell said: ${running.output.trim().slice(-600) || "nothing"}`);
    await running.stop();
    // For what it has seen and not yet written.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    spawnSync("sudo", ["-n", "pkill", "-x", "eslogger"]);
    const files = { installed: judge.filesOpened(opened, shell.bundle, 0, between), connected: judge.filesOpened(opened, shell.bundle, between) };
    note(judge.judgeMessages({ stayed, body: seen?.body ?? null, gateway: gateway.url, paths: gateway.paths, ...files, reads: flag("--reads") }));
    await gateway.stop();
  },
  /** Where the shell keeps its files when nobody tells it. Only on a throwaway machine. */
  async home({ note, say }) {
    if (!process.env.CI || process.platform !== "darwin" || shell.source) return;
    const support = join(homedir(), "Library/Application Support");
    const kept = () => ["outbox.json", "instance.lock"].flatMap((name) => filesNamed(support, name));
    // Left open rather than `--smoke`, which can end before the first write.
    const running = launch(shell, {});
    for (let waited = 0; waited < 60 && kept().length === 0; waited += 1) await new Promise((resolve) => setTimeout(resolve, 500));
    await running.stop();
    const folders = new Set(kept().map((each) => dirname(each.path).replace(support, "")));
    say.push(`      its files are in: ${[...folders].join(", ") || "nowhere this check looked"}`);
    note([{ id: "files: kept in one folder", ok: folders.size === 1, detail: `${folders.size} found` }]);
  },
  /**
   * The page reports to the stranger here, because its own server is the one
   * that goes away. Ordinary launches: a smoke run can end before the copy is made.
   */
  async offline({ home, stranger, page, smoke, note }) {
    const on = profile();
    const url = page("ready", { collector: stranger.url });
    async function open(settleMs) {
      stranger.forget();
      const running = launch(shell, { profile: on, url });
      const report = await stranger.report("ready", 30_000);
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const open = running.code === undefined;
      await running.stop();
      return { report, open };
    }
    const online = await open(8_000);
    await home.stop();
    const offline = await open(1_000);
    const fresh = await smoke(["--smoke-load"], { url });
    await home.start();
    note(judge.judgeOffline({ online: online.report, offline: offline.report, running: offline.open, fresh: fresh.report, freshCode: fresh.code }));
  },
  /**
   * Linux only. A Mac moves nothing out of the Electron app unless Apple's
   * certificate signed both, so there `packaging/move-from-old.sh` in the
   * signing workflow asks this instead.
   */
  async upgrade({ visit, note }) {
    if (!flag("--from-electron")) return;
    if (process.platform !== "linux") throw new Error("--from-electron works on Linux only");
    const root = profile();
    const mark = `m${Date.now()}`;
    const old = join(root, "@context/desktop");
    const electron = shellFrom({ electron: true, args: ["--no-sandbox"] });
    const { seen: before } = await visit("write", { on: old, more: { mark }, reports: ["written"], with: electron });
    // Its own folder and not `--user-data-dir`, which moves nothing. `APPIMAGE` is how an installed copy knows it is one.
    const env = { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: join(root, "data"), XDG_CACHE_HOME: join(root, "cache"), APPIMAGE: shell.command };
    const { seen: after } = await visit("read", { as: { env, installed: true } });
    note(judge.judgeUpgrade({ before: before.written, after: after.read, mark }));
  },
};

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** One launch of `using`: how long until its page reported, and what it then held. */
async function timeOnce({ home, page }, using, on) {
  const before = webkitHelpers();
  home.forget();
  const running = launch(using, { profile: on, url: page("ready") });
  const ready = await home.report("ready", 60_000);
  // Settled, not mid-start: both shells do their first work in this window.
  if (ready !== null) await new Promise((resolve) => setTimeout(resolve, 4_000));
  const memory = ready === null ? null : memoryOf(running.pid, before);
  await running.stop();
  // The other app is timed next, and should not start while this one's helpers are still ending.
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  return ready === null ? null : { ms: ready.atMs - running.startedAtMs, memory };
}

/**
 * The shells take turns, launch by launch. A cloud Mac's speed drifts by more
 * than the two differ, and timing one after the other lays that on one of them.
 */
async function measure(tools, shells) {
  const timed = shells.map((using) => ({ using, on: profile(), took: [] }));
  for (let index = 0; index < runs; index += 1) {
    for (const each of timed) each.took.push(await timeOnce(tools, each.using, each.on));
  }
  return timed.map(({ using, took }) => {
    if (took.includes(null)) return { failed: "the page never reported" };
    const cold = took.map((each) => each.ms);
    return {
      launchToPageMs: { median: median(cold.slice(1).length > 0 ? cold.slice(1) : cold), first: cold[0], all: cold },
      memoryMb: median(took.map((each) => each.memory.mb)),
      processes: took.at(-1).memory.processes,
      sizeMb: using.source ? null : Math.round(sizeOf(using.bundle ?? using.command) / 1024 / 102.4) / 10,
    };
  });
}

const only = option("--only")?.split(",");

/** Run each check, a few at a time, printing a check's rows together. */
async function runChecks(names, atOnce) {
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const tools = await bench();
      const found = [];
      try {
        await checks[name]({ ...tools, note: (each) => found.push(...each) });
      } catch (error) {
        found.push({ id: `${name}: the check itself ran`, ok: false, detail: error.stack });
      }
      await tools.close();
      rows.push(...found);
      console.log([`\n${name}`, ...found.map(line), ...tools.say].join("\n"));
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
}

const line = (row) => `${row.ok ? "PASS" : "FAIL"}  ${row.id}${row.ok ? "" : ` (${row.detail})`}`;

const asked = Object.keys(checks).filter((name) => !only || only.includes(name));
await runChecks(asked.filter((name) => name !== "press"), Number(option("--at-once", "3")));
await runChecks(asked.filter((name) => name === "press"), 1);

// Alone, after everything else has gone: a timing taken beside other work is not a timing.
let measured = null;
let besideMeasured = null;
if (runs > 0 && (!only || flag("--runs"))) {
  const tools = await bench();
  [measured, besideMeasured = null] = await measure(tools, beside ? [shell, beside] : [shell]);
  await tools.close();
  console.log(`\nmeasured  ${JSON.stringify(measured)}`);
  if (beside) console.log(`beside it ${JSON.stringify(besideMeasured)}`);
}

for (const path of profiles) rmSync(path, { recursive: true, force: true, maxRetries: 5 });

const failed = rows.filter((each) => !each.ok).length;
const result = { shell: shell.name, platform: `${process.platform}-${process.arch}`, at: new Date().toISOString(), passed: rows.length - failed, failed, rows, measured, beside: besideMeasured };
if (option("--out")) writeFileSync(option("--out"), `${JSON.stringify(result, null, 2)}\n`);
console.log(`\n${shell.name}: ${rows.length - failed} passed, ${failed} failed`);
const timed = beside ? besideMeasured : measured;
const answered = rows.length > 0 || timed?.launchToPageMs !== undefined;
process.exit(failed === 0 && answered ? 0 : 1);

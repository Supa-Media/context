/**
 * The runner's own copy of a coordinator's old threads (SUPA-325): their records and conversations, kept in this bot's
 * Durable Object, because the kept workspace they live in is thrown away with every deploy (`workspace.js`). The box's
 * side, and what is taken out before anything leaves it, is `threadRecords.mjs`.
 *
 * - **Saved** every `SAVE_MS` while a run goes on, so a box that dies loses minutes and not the thread, and once as it
 *   ends. Only what moved is sent. Nothing goes to Context.
 * - **Brought back** before a run starts: only what the box doesn't have, which after an ordinary run is nothing.
 * - **Forgotten** after 30 days, past `MAX_TOTAL`, on a workspace reset, and when the bot moves to its own computer.
 *
 * `threadFiles` is the index, `{ [name]: { stamp, lines, harness, path, size, key, parts } }`, and each file is `parts`
 * values under `threadFile:<key>:<n>`, since one value holds at most 2 MB. A file is written under a new key and the index
 * turned to it after, so a save cut short leaves the last copy whole. The kill switch is the runner Worker's
 * THREAD_RESUME variable: on unless it is "0" or "off".
 */
import { boxOf } from "./box.js";
import { BOT_USER, HOME, PATH } from "./container.js";
import { COORDINATOR_HOME, restartRetryOf } from "./scripts.js";
import { within, whyFailed } from "./within.js";

export const SAVE_MS = 5 * 60_000;
/** What all of one bot's conversations may weigh here, packed: the newest are kept, and a fresh box takes them all. */
export const MAX_TOTAL = 32 * 1024 * 1024;
const PART = 1_000_000;
const PASS_MS = 30_000;
const MAX_PASSES = 6;
const SCRIPT = "/usr/local/lib/threadRecords.mjs";
const NAME = /^(?:records|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const DATA = /^[A-Za-z0-9+/]+={0,2}$/;

const on = (env) => restartRetryOf(env?.THREAD_RESUME) === "1";
const partKey = (key, n) => `threadFile:${key}:${n}`;

export const packCommand = () => ["node", SCRIPT, "pack"];
export const haveCommand = () => ["node", SCRIPT, "have"];
export const unpackCommand = () => ["node", SCRIPT, "unpack"];

async function forget(storage, file) {
  for (let n = 0; n < file.parts; n += 1) await storage.delete(partKey(file.key, n));
}

/** Everything kept here is dropped. */
export async function dropThreads(storage) {
  const files = (await storage.get("threadFiles")) ?? {};
  await storage.delete("threadFiles");
  for (const file of Object.values(files)) await forget(storage, file);
}

/** One line `pack` printed, checked (the box is untrusted), or null. */
function fileOf(line) {
  let row;
  try { row = JSON.parse(line); } catch { return null; }
  if (row?.sessions || row?.more) return row;
  if (!NAME.test(row?.name ?? "") || typeof row.stamp !== "string" || row.stamp.length > 80 || typeof row.data !== "string" || !DATA.test(row.data)) return null;
  if (row.name === "records") return { name: "records", stamp: row.stamp, data: row.data };
  if (!Number.isSafeInteger(row.lines) || typeof row.path !== "string" || row.path.length > 300 || !["claude-code", "codex"].includes(row.harness)) return null;
  return { name: row.name, stamp: row.stamp, lines: row.lines, harness: row.harness, path: row.path, data: row.data };
}

/** One pass: `{ more, saved }`. Null when the bot was reset meanwhile, so nothing of it may be kept. */
async function savePass(runner, run, env) {
  const { storage } = runner;
  let files = (await storage.get("threadFiles")) ?? {};
  const KNOWN = JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, { stamp }]) => [name, stamp])));
  const out = await within(boxOf(runner.ctx).exec(packCommand(), { user: BOT_USER, env: { ...env, KNOWN }, stderr: "ignore" }).then((p) => p.output()), PASS_MS, "threads");
  if (out.exitCode) throw Error("The box packed no threads");
  let more = false, named = null, saved = 0;
  for (const line of new TextDecoder().decode(out.stdout).split("\n")) {
    const row = line && fileOf(line);
    if (!row) continue;
    if (row.more) more = true;
    if (row.sessions) named = new Set(["records", ...row.sessions]);
    if (row.more || row.sessions) continue;
    const { name, data, ...rest } = row;
    const key = crypto.randomUUID(), parts = Math.ceil(data.length / PART);
    for (let n = 0; n < parts; n += 1) await storage.put(partKey(key, n), data.slice(n * PART, (n + 1) * PART));
    const old = files[name];
    const file = { ...rest, size: data.length, key, parts };
    if (((await storage.get("workspaceDroppedAt")) ?? 0) >= run.startedAt) {
      await forget(storage, file);
      return null;
    }
    files = { ...files, [name]: file };
    await storage.put("threadFiles", files);
    if (old) await forget(storage, old);
    saved += 1;
  }
  // What no record names any more, then the oldest past the limit (`sessions` is newest first).
  if (named !== null && named.size > 1) {
    let total = 0;
    const kept = [...named].filter((name) => files[name]).filter((name) => (total += files[name].size) <= MAX_TOTAL * 4 / 3);
    const gone = Object.keys(files).filter((name) => !kept.includes(name));
    if (gone.length) {
      const dropped = gone.map((name) => files[name]);
      await storage.put("threadFiles", Object.fromEntries(kept.map((name) => [name, files[name]])));
      for (const file of dropped) await forget(storage, file);
    }
  }
  return { more, saved };
}

const boxEnv = () => ({ PATH, HOME, COORDINATOR_HOME });

/**
 * Copies out what changed in the run's threads, called at every poll and again as the run ends (`all`, which waits for
 * no time and goes on to the last file). Best effort: a run is never failed by it. When it last did is in storage,
 * because the object can be put out of memory between two polls, and a time kept there would start again each time.
 */
export async function saveThreads(runner, run, log, { all = false } = {}) {
  if (!run?.coordinator || !on(runner.env) || !boxOf(runner.ctx).running) return;
  try {
    if (!all && Date.now() - ((await runner.storage.get("threadsSavedAt")) ?? 0) < SAVE_MS) return;
    await runner.storage.put("threadsSavedAt", Date.now());
    let saved = 0;
    for (let pass = 0; pass < (all ? MAX_PASSES : 1); pass += 1) {
      const did = await savePass(runner, run, boxEnv());
      saved += did?.saved ?? 0;
      if (!did?.more) break;
    }
    if (saved) log({ event: "threads_saved", files: saved });
  } catch (error) {
    log({ event: "threads_save_failed", why: whyFailed(error) });
  }
}

/** Puts back what the opened box doesn't have. Best effort: without it a bot only can't reopen its older threads. */
export async function bringThreads(runner, log) {
  const { storage } = runner;
  const files = (await storage.get("threadFiles")) ?? {};
  if (!on(runner.env) || !files.records) return;
  const run = (command, options) => within(boxOf(runner.ctx).exec(command, { user: BOT_USER, env: boxEnv(), stderr: "ignore", ...options }).then((p) => p.output()), PASS_MS, "threads");
  try {
    const here = JSON.parse(new TextDecoder().decode((await run(haveCommand())).stdout));
    // The records go first: they say which conversations there are.
    const wanted = ["records", ...Object.keys(files).filter((name) => name !== "records" && !(here[name] >= files[name].lines))];
    const encoder = new TextEncoder();
    let next = 0;
    const stdin = new ReadableStream({
      async pull(controller) {
        if (next >= wanted.length) return controller.close();
        const name = wanted[next++];
        const { harness, path, lines, key, parts } = files[name];
        const data = [];
        for (let n = 0; n < parts; n += 1) data.push(await storage.get(partKey(key, n)));
        controller.enqueue(encoder.encode(JSON.stringify({ name, harness, path, lines, data: data.join("") }) + "\n"));
      },
    });
    const { exitCode } = await run(unpackCommand(), { stdin, stdout: "ignore" });
    if (exitCode) throw Error("The box took no threads");
    if (wanted.length > 1) log({ event: "threads_brought", files: wanted.length - 1 });
  } catch {
    log({ event: "threads_bring_failed" });
  }
}

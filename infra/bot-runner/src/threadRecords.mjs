/**
 * A coordinator's old threads (SUPA-325): what each one was, and its whole conversation, so the bot can find a thread
 * again and reopen it in a later run (Seyi, 2026-12-24). The box only; `threadKeeper.js` is the runner's side.
 *
 * - **`thread-records.json`** in COORDINATOR_HOME, part of the kept workspace: one record a thread, and `last`, the
 *   highest number given out. Numbers go on across runs, so `t-12` is one thread for good. The helper pool is its only
 *   writer during a run.
 * - **The conversation** is the harness's own session file, left where the harness keeps it. A reopened thread goes on
 *   in the same file under a new number, so the newest record of a session stands for the whole of it.
 * - **`pack`, `have` and `unpack`** are the commands the runner copies both out and back in with: a deploy throws the
 *   kept workspace away. What leaves the box has every known secret shape taken out.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { codexTokens, sessionCounts } from "./codexUsage.mjs";
import { fieldWithoutSecret, withoutSecrets } from "./scrub.mjs";

/** Records older than this, or past this many, are forgotten with their conversations. */
export const KEEP_MS = 30 * 86_400_000;
export const MAX_RECORDS = 300;
const MAX_BRIEF = 1500;
const MAX_RESULT = 1000;
/** One conversation larger than this, packed, is not copied out: its record stays, and it starts over if reopened. */
export const MAX_PACKED = 4 * 1024 * 1024;
/** What one `pack` prints at most; the runner asks again for the rest. */
export const MAX_PASS = 12 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ID = /^t-([1-9]\d{0,5})$/;
const PATH = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/[A-Za-z0-9_.:-]+\.jsonl$/;
const HARNESSES = ["claude-code", "codex"];
const words = (value, max) => withoutSecrets(String(value ?? "")).trim().slice(0, max);

/** Whether this run keeps its threads: a coordinator's, on a harness that can resume, with THREAD_RESUME not "0". */
export const recordsOn = (env = process.env) =>
  env.COORDINATOR === "1" && env.THREAD_RESUME !== "0" && Boolean(env.COORDINATOR_HOME) && HARNESSES.includes(env.HELPER_HARNESS || "claude-code");

const recordsFile = (home) => join(home, "thread-records.json");

/** `{ last, threads }`, oldest first; empty when there is no readable file. */
export function readRecords(home) {
  let said = null;
  try { said = JSON.parse(readFileSync(recordsFile(home), "utf8")); } catch { /* none yet */ }
  const threads = (Array.isArray(said?.threads) ? said.threads : []).filter((each) => ID.test(each?.id ?? "") && typeof each.name === "string");
  const highest = threads.reduce((max, each) => Math.max(max, Number(each.id.slice(2))), 0);
  return { last: Math.max(highest, Number.isSafeInteger(said?.last) ? said.last : 0), threads };
}

function writeRecords(home, { last, threads }) {
  mkdirSync(home, { recursive: true });
  writeFileSync(recordsFile(home) + ".tmp", JSON.stringify({ last, threads }), { mode: 0o600 });
  renameSync(recordsFile(home) + ".tmp", recordsFile(home));
}

// ── Where each harness keeps a conversation ──

const rootOf = (harness, env) => harness === "codex" ? join(env.COORDINATOR_HOME, "thread-sessions")
  : join(env.CLAUDE_CONFIG_DIR || join(env.HOME ?? "/nonexistent", ".claude"), "projects");

const claudeProject = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-");

/**
 * Move a Claude Code session file to the project dir of the cwd that will resume it, since Claude Code looks under
 * the current cwd's encoded folder. A new session has no file yet and creates it there. Returns whether a file was
 * found and is now in place (true also when there was nothing to move).
 */
export function placeClaudeSession(session, cwd, env = process.env) {
  if ((env.HELPER_HARNESS || "claude-code") !== "claude-code") return true;
  if (session === undefined || session === null) return true;
  if (typeof cwd !== "string" || cwd === "" || !UUID.test(session)) return false;
  const root = rootOf("claude-code", env);
  const target = join(root, claudeProject(cwd), `${session}.jsonl`);
  if (existsSync(target)) return true;
  const rel = sessionFiles("claude-code", env).get(session);
  if (!rel) return true;
  const source = join(root, rel);
  if (source === target) return true;
  try {
    mkdirSync(dirname(target), { recursive: true });
    renameSync(source, target);
    return true;
  } catch {
    return false;
  }
}

/** Every session file of a harness by session id, as paths under its root. */
function sessionFiles(harness, env) {
  const files = new Map();
  const walk = (at, depth) => {
    let entries = [];
    try { entries = readdirSync(join(rootOf(harness, env), at), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = at ? at + "/" + entry.name : entry.name;
      if (entry.isDirectory()) { if (depth > 0) walk(path, depth - 1); continue; }
      const id = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i.exec(entry.name)?.[1];
      if (id) files.set(id, path);
    }
  };
  walk("", harness === "codex" ? 3 : 1);
  return files;
}

/** Codex keeps sessions in its own home, which goes with the run, so that folder is linked into the kept one. */
function linkSessions(env) {
  if (env.HELPER_HARNESS !== "codex" || !env.CODEX_HOME) return;
  const root = rootOf("codex", env);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!existsSync(join(env.CODEX_HOME, "sessions"))) symlinkSync(root, join(env.CODEX_HOME, "sessions"));
}

/**
 * What a kept Codex session had used by now, to take off its next total; null for a harness that counts each turn. A
 * file that can't be read counts that total whole, as before: a count never stops a thread.
 */
function usedBefore(harness, session, env) {
  const file = harness === "codex" ? sessionFiles(harness, env).get(session) : undefined;
  if (!file) return null;
  try { return codexTokens(sessionCounts(readFileSync(join(rootOf(harness, env), file), "utf8"))?.total_token_usage); } catch { return null; }
}

// ── The pool's side ──

const rowsOf = (tasks) => tasks.filter((task) => task.kind !== "task" && task.note).map(({ note, thread }) => ({ note, ...(thread ? { thread } : {}) }));
const nothing = { env: {}, prompt: "", session() {}, get sessionId() { return null; }, fresh() { return { env: {}, before: null }; }, end() {} };

/** Drops what is too old or too much, with the conversations no record names any more. */
function pruned(threads, env, now) {
  const kept = threads.filter((each) => now - (each.endedAt ?? each.startedAt) < KEEP_MS).slice(-MAX_RECORDS);
  const named = new Set(kept.map((each) => each.session));
  const gone = threads.filter((each) => each.session && !named.has(each.session));
  for (const harness of new Set(gone.map((each) => each.harness))) {
    const files = sessionFiles(harness, env);
    for (const { session } of gone) if (files.has(session)) rmSync(join(rootOf(harness, env), files.get(session)), { force: true });
  }
  return kept;
}

/**
 * The pool's records for one run. `open` answers what a thread's process starts with: the `env` that makes the harness
 * keep or reopen its session (`harnesses.js`), and what a reopened thread is told first. A failed write never stops a thread.
 */
export function threadRecords(env = process.env, now = Date.now) {
  if (!recordsOn(env)) return { open: () => nothing };
  const home = env.COORDINATOR_HOME, harness = env.HELPER_HARNESS || "claude-code";
  const state = readRecords(home);
  const save = () => {
    try { state.threads = pruned(state.threads, env, now()); writeRecords(home, state); } catch { /* the next change writes it */ }
  };
  // A run that died left its threads open; nobody works on them now.
  const left = state.threads.filter((each) => !each.endedAt);
  for (const each of left) Object.assign(each, { endedAt: now(), state: "failed", reason: "cut-off" });
  if (left.length) save();
  try { linkSessions(env); } catch { /* its threads start over if reopened */ }
  return {
    open({ group, model, tasks }) {
      const [first = {}] = tasks;
      const from = first.resume ? reopenable(state.threads, first.resume, env) : null;
      const session = from?.session ?? (harness === "claude-code" ? randomUUID() : null);
      const record = {
        id: "t-" + group, name: words(first.name ?? first.note ?? "Managed work", 80), description: words(first.description, 200), brief: words(first.brief, MAX_BRIEF),
        size: first.size ?? "medium", harness, model, session, ...(from ? { continues: from.id } : {}),
        rows: rowsOf(tasks).slice(0, 10),
        startedAt: now(), endedAt: null, state: "working",
      };
      state.last = Math.max(state.last, group);
      state.threads.push(record);
      save();
      return {
        env: harness === "codex" ? { HELPER_EPHEMERAL: "", ...(from ? { HELPER_RESUME: "resume", HELPER_SESSION: session } : {}) }
          : { HELPER_SESSION: (from ? "--resume " : "--session-id ") + session },
        before: from ? usedBefore(harness, session, env) : null,
        prompt: from ? reopenedPrompt(from, group) : "",
        /** What the same thread goes on with once it was given more (`threadMore.mjs`); `fresh` when its session is unknown. */
        next: env.THREAD_MORE === "0" ? null : (added) => {
          record.rows = [...record.rows, ...rowsOf(added)].slice(0, 20);
          save();
          const known = Boolean(record.session);
          return { fresh: !known, before: known ? usedBefore(harness, record.session, env) : null, env: harness === "codex" ? { HELPER_EPHEMERAL: "", ...(known ? { HELPER_RESUME: "resume", HELPER_SESSION: record.session } : {}) } : { HELPER_SESSION: "--resume " + record.session } };
        },
        /** The session id the harness chose itself (Codex). */
        session(id) {
          if (record.session === id || !UUID.test(id ?? "")) return;
          record.session = id;
          save();
        },
        /** The session id a harness is started or resumed with (the `session(id)` method above is the Codex setter). */
        get sessionId() { return record.session; },
        /** Starts this thread again in a brand-new session, never resuming the old one; the old conversation is untouched. */
        fresh() {
          const next = harness === "claude-code" ? randomUUID() : null;
          record.session = next;
          record.endedAt = null;
          record.state = "working";
          save();
          return {
            env: harness === "codex" ? { HELPER_EPHEMERAL: "", HELPER_RESUME: "", HELPER_SESSION: "" } : { HELPER_SESSION: "--session-id " + next, HELPER_RESUME: "" },
            before: null,
          };
        },
        end(result, row) {
          Object.assign(record, { endedAt: now(), state: row?.state ?? (result.status === "done" ? "done" : "failed"), ...(result.reason ? { reason: words(result.reason, 40) } : {}),
            ...(row?.pr ? { pr: row.pr } : {}), ...(typeof result.report === "string" ? { result: words(result.report, MAX_RESULT) } : {}) });
          save();
        },
      };
    },
  };
}

function reopenedPrompt(from, group) {
  return `\nYour bot's coordinator has reopened you. Everything above is your own earlier work as thread ${from.id}, which ended ${new Date(from.endedAt).toISOString()}; ` +
    `you are thread t-${group} now, so use ${group} in thread-steps and thread-message. It is ${new Date().toISOString()}. Things may have moved on: files you left uncommitted can be gone, ` +
    "pull requests may have merged or closed, and notes and mail may have changed, so check before you rely on them. What is asked of you now is the brief below, not the old one.\n";
}

// ── The coordinator's side ──

/** The newest record of the conversation `id` belongs to, or null: a thread reopened as t-9 is t-9, whatever it was. */
export function currentOf(threads, id) {
  const asked = threads.find((each) => each.id === id);
  if (!asked) return null;
  const follow = (record) => {
    const next = threads.findLast((each) => each.continues === record.id);
    return next ? follow(next) : record;
  };
  return follow(asked);
}

/** Why a record's conversation can't be opened here, or null when it can. */
export function closedFor(record, env = process.env) {
  if (record.harness !== (env.HELPER_HARNESS || "claude-code")) return "it ran on another model provider";
  if (!UUID.test(record.session ?? "") || !sessionFiles(record.harness, env).has(record.session)) return "its conversation was not kept";
  return null;
}

function reopenable(threads, id, env) {
  const record = threads.find((each) => each.id === id);
  return record && !closedFor(record, env) ? record : null;
}

/**
 * Old threads that match every word of `query`, newest first, one line a conversation. All of a conversation's records
 * are searched, so a reopened thread is still found by what it first did.
 */
export function findRecords(threads, query = "", { max = 15 } = {}) {
  const wanted = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const found = [];
  for (const record of [...threads].reverse()) {
    if (threads.some((each) => each.continues === record.id)) continue;
    const chain = [record];
    for (let from = record.continues; from; from = chain.at(-1).continues) {
      const before = threads.find((each) => each.id === from);
      if (!before) break;
      chain.push(before);
    }
    const text = chain.map((each) => [each.id, each.name, each.description, each.brief, each.result, each.pr, ...(each.rows ?? []).flatMap((row) => [row.note, row.thread])].join(" ")).join(" ").toLowerCase();
    if (wanted.every((word) => text.includes(word))) found.push({ record, was: chain.slice(1).map((each) => each.id) });
  }
  return { threads: found.slice(0, max), more: Math.max(0, found.length - max) };
}

/** The old thread that last worked on a row's note and mail thread, by "note#thread", for the work list (`snapshotOf`). */
export function earlierThreads(home) {
  const byRow = new Map();
  if (!home) return byRow;
  const { threads } = readRecords(home);
  for (const record of threads) for (const { note, thread } of record.rows ?? []) byRow.set(note + "#" + (thread ?? ""), record.id);
  return byRow;
}

// ── Out of the box and back ──

/** One JSON line with its secrets taken out. What a model signed or encrypted is left whole: changed, it is refused. */
function cleanLine(line) {
  const clean = (value, key, type) => {
    if (typeof value === "string") return ["signature", "encrypted_content"].includes(key) || (key === "data" && ["redacted_thinking", "base64"].includes(type)) ? value : fieldWithoutSecret(key, value);
    if (Array.isArray(value)) {
      // A signed thought can't be edited, only left out.
      return value.filter((each) => !(each?.type === "thinking" && withoutSecrets(String(each.thinking)) !== each.thinking)).map((each) => clean(each));
    }
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, clean(each, name, value.type)]));
    return value;
  };
  try { return JSON.stringify(clean(JSON.parse(line))); } catch { return "{}"; }
}

const whole = (text) => text.slice(0, text.lastIndexOf("\n") + 1);
const linesOf = (file) => { try { return whole(readFileSync(file, "utf8")).split("\n").length - 1; } catch { return 0; } };
const bySession = (threads) => new Map(threads.filter((each) => UUID.test(each.session ?? "")).map((each) => [each.session, each]));

/**
 * Prints what the runner doesn't have yet, one JSON line each: first the sessions still named, newest first, then the
 * records, then each conversation that moved. `known` is the runner's stamps by name.
 */
export function pack(env, known = {}, print = (line) => process.stdout.write(line + "\n")) {
  const { last, threads } = readRecords(env.COORDINATOR_HOME);
  const sessions = [...bySession(threads)].reverse();
  print(JSON.stringify({ sessions: sessions.map(([id]) => id) }));
  if (!threads.length) return;
  let size = 0;
  const send = (row, bytes) => {
    if (size > 0 && size + bytes.length * 4 / 3 > MAX_PASS) return false;
    size += bytes.length * 4 / 3;
    print(JSON.stringify({ ...row, data: bytes.toString("base64") }));
    return true;
  };
  const records = JSON.stringify({ last, threads });
  const stamp = createHash("sha256").update(records).digest("hex").slice(0, 24);
  if (known.records !== stamp) send({ name: "records", stamp }, gzipSync(records));
  const files = new Map(HARNESSES.map((harness) => [harness, sessionFiles(harness, env)]));
  for (const [id, record] of sessions) {
    const path = files.get(record.harness)?.get(id);
    // An ended thread's file no longer changes, so one the runner has is not read again.
    if (!path || (record.endedAt && known[id] === record.id + "-" + record.endedAt)) continue;
    let text;
    try { text = whole(readFileSync(join(rootOf(record.harness, env), path), "utf8")); } catch { continue; }
    const rows = text.split("\n").slice(0, -1);
    const now = record.id + "-" + (record.endedAt ?? "l" + rows.length);
    if (!rows.length || known[id] === now) continue;
    const bytes = gzipSync(rows.map(cleanLine).join("\n") + "\n");
    if (bytes.length > MAX_PACKED) continue;
    if (!send({ name: id, stamp: now, harness: record.harness, path, lines: rows.length }, bytes)) { print(JSON.stringify({ more: true })); return; }
  }
}

/** Prints how many lines this box has of each conversation its own records name. */
export function have(env) {
  const lines = {};
  for (const harness of HARNESSES) {
    const files = sessionFiles(harness, env);
    for (const [id, record] of bySession(readRecords(env.COORDINATOR_HOME).threads)) if (record.harness === harness && files.has(id)) lines[id] = linesOf(join(rootOf(harness, env), files.get(id)));
  }
  return lines;
}

/** Puts one line of the runner's copy back. Records are joined with the box's own; a longer conversation here is kept. */
export function unpackLine(env, line) {
  const { name, harness, path, lines, data } = JSON.parse(line);
  const text = gunzipSync(Buffer.from(data, "base64")).toString("utf8");
  if (name === "records") {
    const [kept, own] = [JSON.parse(text), readRecords(env.COORDINATOR_HOME)];
    const threads = new Map(kept.threads.map((each) => [each.id, each]));
    for (const each of own.threads) if (each.endedAt || !threads.has(each.id)) threads.set(each.id, each);
    writeRecords(env.COORDINATOR_HOME, { last: Math.max(kept.last, own.last), threads: [...threads.values()].sort((a, b) => a.id.slice(2) - b.id.slice(2)) });
    return;
  }
  if (!UUID.test(name) || !HARNESSES.includes(harness) || !PATH.test(path) || !path.endsWith(name + ".jsonl")) return;
  const file = join(rootOf(harness, env), path);
  if (linesOf(file) >= lines) return;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file + ".tmp", text, { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command] = process.argv;
  if (command === "pack") pack(process.env, JSON.parse(process.env.KNOWN || "{}"));
  else if (command === "have") process.stdout.write(JSON.stringify(have(process.env)));
  else if (command === "unpack") {
    for await (const line of createInterface({ input: process.stdin })) {
      try { unpackLine(process.env, line); } catch { /* one that can't be read is one that starts over */ }
    }
  }
}

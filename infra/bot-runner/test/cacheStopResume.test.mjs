// SUPA-367: after the box cache guard stops a helper (`box_cache_stop`), the pool relaunches the same group in a fresh
// session with a bounded recap of its own last report and checklist, at most twice, within the run deadline, keeping
// one thread id and one terminal result. The cache guard itself (boxCache.js) is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openCache, cacheStep, guarded } from "../src/boxCache.js";
import { counting, countOf, workOf } from "../src/answerCount.js";
import { CACHE_RELAUNCH_CAP, CACHE_RELAUNCH_MARGIN_MS, RECAP_MAX_CHARS, WORK_TOKEN, cacheStopRecap, freshWorkToken, helperDeadline, mayRelaunch, workHeader } from "../src/threads.mjs";
import { outcomeOf } from "../src/texHelperScripts.js";
import { readRecords, threadRecords } from "../src/threadRecords.mjs";

const NEED = ["work.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs",
  "workHints.mjs", "helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs",
  "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs",
  "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs",
  "budget.mjs", "heavy-lock.sh", "texPool.mjs"];
const NOTICE = "Low prompt cache use stopped this helper. Resume saved work in a smaller context. Do not repeat the prompt or mail another bot to recover.";
const STOP = "Saved my edit in foo.txt.\nbox_cache_stop: Low prompt cache use. This agent stopped after 18 calls (0% cached in the last ten). Resume saved work in a smaller context.";

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "cache-stop-resume-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "run");
  mkdirSync(dir);
  const local = (text) => text.replaceAll("/tmp/botrun", dir)
    .replaceAll("/usr/local/lib/context-work.mjs", dir + "/context-work.mjs")
    .replaceAll("/usr/local/lib/helperPool.mjs", dir + "/helperPool.mjs");
  for (const file of NEED) {
    const name = file === "work.mjs" ? "context-work.mjs" : file;
    writeFileSync(join(dir, name), local(readFileSync(new URL("../src/" + file, import.meta.url), "utf8")));
  }
  return { base, dir };
}

async function poolOf(t) {
  const made = sandbox(t);
  return { ...made, pool: await import(pathToFileURL(join(made.dir, "helperPool.mjs")).href), texPool: await import(pathToFileURL(join(made.dir, "texPool.mjs")).href) };
}

const FIXTURE = String.raw`#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const base = process.env.TEST_BASE, dir = process.env.TEST_DIR;
const args = [...process.argv.slice(2), ...String(process.env.HELPER_SESSION ?? "").trim().split(/\s+/).filter(Boolean)];
const input = fs.readFileSync(0, "utf8");
const countFile = path.join(base, "count");
let n = 1;
try { n = Number(fs.readFileSync(countFile, "utf8")) + 1; } catch {}
fs.writeFileSync(countFile, String(n));
const resumed = args.includes("--resume");
const sessionArg = args[args.indexOf(resumed ? "--resume" : "--session-id") + 1] ?? null;
const session = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionArg ?? "") ? sessionArg : null;
const header = process.env.ANTHROPIC_CUSTOM_HEADERS ?? "";
const modes = JSON.parse(fs.readFileSync(path.join(base, "modes.json"), "utf8"));
const shared = JSON.parse(fs.readFileSync(path.join(base, "shared.json"), "utf8"));
const mode = modes[n - 1] ?? "stop";
let file = null;
if (session) {
  file = path.join(process.env.HOME, ".claude", "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"), session + ".jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, "session " + session + "\n");
}
if (shared.steps && n === 1) {
  fs.mkdirSync(path.join(dir, "thread-steps"), { recursive: true });
  fs.writeFileSync(path.join(dir, "thread-steps", "1.json"), JSON.stringify({ steps: shared.steps, state: "working" }));
}
const row = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, "threads.json"), "utf8")).threads.find((each) => each.id === "t-1") ?? null; } catch { return null; } })();
fs.appendFileSync(path.join(base, "attempts.jsonl"), JSON.stringify({
  n, mode, session, resumed, header, input, file,
  env: { HELPER_SESSION: process.env.HELPER_SESSION ?? null, HELPER_RESUME: process.env.HELPER_RESUME ?? null,
    HELPER_EPHEMERAL: process.env.HELPER_EPHEMERAL ?? null, POOL_DEADLINE_MS: process.env.POOL_DEADLINE_MS ?? null },
  published: fs.existsSync(path.join(dir, "helper-1.json")),
  thread: row ? { id: row.id, state: row.state, endedAt: row.endedAt, reason: row.reason ?? null } : null,
}) + "\n");
if (shared.exitOnAttempt === n) fs.writeFileSync(path.join(dir, "model-exit"), "0");
if (mode === "hang") {
  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "working" }] } }));
  setInterval(() => {}, 1000);
} else if (mode === "done") {
  console.log(JSON.stringify({ type: "result", result: "Did the work.", is_error: false, usage: { input_tokens: 5, output_tokens: 2 } }));
} else {
  console.log(JSON.stringify({ type: "result", result: shared.report ?? ${JSON.stringify(STOP)}, is_error: true, usage: { input_tokens: 100, output_tokens: 1 } }));
}
`;

async function setupRun(t, { modes, shared = {}, tasks = [{ id: "1", version: "v", kind: "doc", note: "projects/card-0/about.md", disposition: "actionable" }], env = {}, before = null, trial = false }) {
  const made = await poolOf(t);
  const home = join(made.base, "home");
  mkdirSync(join(home, "work"), { recursive: true });
  const claude = join(made.base, "claude");
  writeFileSync(claude, FIXTURE, { mode: 0o755 });
  writeFileSync(join(made.base, "modes.json"), JSON.stringify(modes));
  writeFileSync(join(made.base, "shared.json"), JSON.stringify(shared));
  const trialEnv = {};
  if (trial) {
    const repo = join(made.base, "repo");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "first", "--allow-empty"]);
    const id = randomUUID();
    writeFileSync(join(made.dir, "prepare"), "ok");
    writeFileSync(join(made.dir, "repos-ready"), "");
    writeFileSync(join(made.dir, "trial-" + id), "");
    Object.assign(trialEnv, { CHECKOUT_TRIAL: id, CHECKOUT_UNTIL: String(Date.now() + 60_000), HELPER_WORKTREE_BASE: made.base, HELPER_WORKTREES: "1", REPOS: "" });
  }
  const patch = {
    TEST_BASE: made.base, TEST_DIR: made.dir, HOME: home, PATH: process.env.PATH,
    AGENTS: JSON.stringify({ helper: { prompt: "fixture helper" } }),
    COORDINATOR: "1", COORDINATOR_HOME: join(home, ".coordinator"),
    HELPER_HARNESS: "claude-code", THREAD_RESUME: "1", HELPER_NOTES: "0", HELPER_CLASSES: "0",
    BOX_MEMORY_MIB: "12288", MODEL: "fixture",
    HELPER_MODELS: JSON.stringify({ small: "fixture-small", medium: "fixture-medium", large: "fixture-large" }),
    POOL_DEADLINE_MS: String(Date.now() + 3_600_000),
    ...trialEnv, ...env,
  };
  const prior = {};
  for (const [key, value] of Object.entries(patch)) {
    prior[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  before?.(made);
  const watcher = setInterval(() => {
    if (existsSync(join(made.dir, "helper-1.json"))) writeFileSync(join(made.dir, "model-exit"), "0");
  }, 30);
  t.after(() => clearInterval(watcher));
  await made.pool.supervise(made.dir, () => new Map([[1, tasks]]), "node " + claude, 2, null, 0);
  const attemptsPath = join(made.base, "attempts.jsonl");
  const attempts = existsSync(attemptsPath) ? readFileSync(attemptsPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const read = (name) => (existsSync(join(made.dir, name)) ? readFileSync(join(made.dir, name), "utf8") : null);
  const threads = () => JSON.parse(read("threads.json") ?? '{"threads":[]}').threads;
  const records = () => JSON.parse(readFileSync(join(home, ".coordinator", "thread-records.json"), "utf8"));
  return { ...made, attempts, read, threads, records, result: () => JSON.parse(read("helper-1.json")), stats: () => JSON.parse(read("helper-stats.json")) };
}

test("a fresh relaunch updates the one group record with a new session and never resumes the old one", (t) => {
  const mk = (harness) => {
    const base = mkdtempSync(join(tmpdir(), "relaunch-record-"));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    return { HOME: base, COORDINATOR_HOME: join(base, ".coordinator"), COORDINATOR: "1", HELPER_HARNESS: harness };
  };
  const claude = mk("claude-code");
  const first = threadRecords(claude, () => 1000).open({ group: 1, model: "m", tasks: [{ name: "One" }] });
  const oldSession = first.sessionId;
  const fresh = first.fresh();
  assert.equal(fresh.env.HELPER_RESUME, "");
  assert.equal(fresh.env.HELPER_SESSION, "--session-id " + first.sessionId);
  assert.notEqual(first.sessionId, oldSession);
  assert.equal(fresh.before, null);
  const rows = readRecords(claude.COORDINATOR_HOME).threads;
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].session, rows[0].state, rows[0].endedAt], ["t-1", first.sessionId, "working", null]);
  const codex = mk("codex");
  const runner = threadRecords(codex, () => 1000).open({ group: 1, model: "m", tasks: [{ name: "One" }] });
  assert.equal(runner.sessionId, null);
  const codexFresh = runner.fresh();
  assert.equal(codexFresh.env.HELPER_EPHEMERAL, "");
  assert.equal(codexFresh.env.HELPER_RESUME, "");
  assert.equal(codexFresh.env.HELPER_SESSION, "");
  const next = "0199aaaa-2222-7333-8444-555555555555";
  runner.session(next);
  assert.equal(readRecords(codex.COORDINATOR_HOME).threads.at(-1).session, next);
});

test("a relaunched attempt gets a distinct valid work token while the visible thread stays t-<group>", () => {
  const taken = new Set(["t-1", "t-900000"]);
  const token = freshWorkToken(taken);
  assert.equal(token, "t-900001");
  assert.match(token, WORK_TOKEN);
  assert.notEqual(token, "t-1");
  const tasks = [{ note: "projects/card-0/about.md" }, { note: "projects/other-one/brief.md" }];
  assert.equal(workHeader(1, tasks), "x-context-work: t-1 card-0 other-one");
  assert.equal(workHeader(1, tasks, token), "x-context-work: " + token + " card-0 other-one");
  assert.equal(workHeader(1, tasks, "not-a-token"), "x-context-work: t-1 card-0 other-one", "invalid tokens fall back to the group");
  assert.notEqual(freshWorkToken(taken), token);
});

test("the box cache guard still stops the fresh attempt on its own scope and keeps the old scope stopped", async () => {
  const store = new Map();
  const storage = {
    get: (key) => structuredClone(store.get(key)),
    put: (key, value) => store.set(key, structuredClone(value)),
    list: ({ prefix, limit }) => new Map([...store].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
    delete: (key) => (Array.isArray(key) ? key : [key]).forEach((id) => store.delete(id)),
    transaction: (fn) => fn(storage),
  };
  const count = countOf({ workspaceId: "ws_x", bot: "ledger", owner: "@nora" }, { countId: "r", model: "deepseek-flash", agentCacheFloor: "50" }, "helper");
  await openCache(storage, count);
  const ask = async (header) => {
    const request = new Request("https://example.invalid/messages", { method: "POST", headers: { "x-context-work": header } });
    const usage = { input_tokens: 100000, cache_read_input_tokens: 0 };
    const line = "data: " + JSON.stringify({ model: "test", usage }) + "\n\n";
    const result = await guarded(request, { count }, () => ({ cacheStep: (input) => cacheStep(storage, input) }), () => new Response(line), { later() {}, tell: async () => true });
    await result.text();
    return result.status;
  };
  for (let i = 0; i < 15; i += 1) assert.equal(await ask("t-1 card-0"), 200);
  assert.equal(await ask("t-1 card-0"), 403, "the old scope is stopped");
  const fresh = "t-900001 card-0";
  assert.equal(await ask(fresh), 200, "the fresh attempt begins on a clean scope, not the stored cache stop");
  assert.equal(await ask("t-1 card-0"), 403, "the old scope stays stopped");
  for (let i = 0; i < 14; i += 1) assert.equal(await ask(fresh), 200);
  assert.equal(await ask(fresh), 403, "the guard still stops the fresh attempt at the same threshold");
  assert.equal(await ask("t-900002 card-0"), 200, "a later attempt has its own scope");
});

test("accounting counts the fresh attempt's answers once under its own valid run key and projects", async () => {
  const count = countOf({ workspaceId: "ws_1", bot: "ledger", owner: "@nora" }, { countId: "c1", model: "deepseek-flash" });
  assert.deepEqual(workOf("t-900001 card-0", count), { part: "helper", run: "c1:t-900001", named: ["card-0"] });
  const rows = [
    { type: "message_start", message: { model: "deepseek/deepseek-v4.1-flash-1214", provider: "Pareto Inference", usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 1 } } },
    { type: "message_delta", usage: { output_tokens: 40, cost: 0.0123 } },
  ];
  const text = rows.map((row) => `event: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`).join("");
  const told = [], logged = [], jobs = [];
  const answer = counting(new Response(text, { headers: { "content-type": "text/event-stream" } }), {
    count, header: "t-900001 card-0", id: "fresh-answer", wait: async () => {}, later: (job) => jobs.push(job), log: (row) => logged.push(row),
    tell: async (report) => { told.push(report); return true; },
  });
  await answer.text();
  await Promise.all(jobs);
  assert.equal(told.length, 1);
  assert.equal(told[0].key, "use:fresh-answer", "each answer's use key is sent once");
  assert.deepEqual([told[0].use.part, told[0].use.run, told[0].use.named], ["helper", "c1:t-900001", ["card-0"]]);
  assert.equal(logged[0].counted, true);
});

test("the saved-work recap stays bounded, uses only the helper's own report and checklist, and trims whole lines", async (t) => {
  await poolOf(t);
  const reportLines = Array.from({ length: 200 }, (_, i) => `report line ${i} ` + "x".repeat(80));
  const steps = [{ text: "Read the brief", state: "done" }, { text: "Write the fix", state: "doing" }, { text: "Test it", state: "todo" }];
  const result = { status: "failed", reason: "cache-stop", report: [NOTICE, "Saved my edit in foo.txt", "box_cache_stop: Low prompt cache use. This agent stopped after 18 calls (0% cached in the last ten). Resume saved work in a smaller context.", ...reportLines].join("\n") };
  const recap = cacheStopRecap({ result, steps });
  assert.ok(recap.length <= RECAP_MAX_CHARS);
  assert.match(recap, /after 18 calls \(0% cached in the last ten\)/);
  assert.match(recap, /continuing the same work in a fresh, smaller context/);
  assert.match(recap, /- \[done\] Read the brief/);
  assert.match(recap, /- \[doing\] Write the fix/);
  assert.match(recap, /- \[todo\] Test it/);
  assert.match(recap, /Saved my edit in foo\.txt/);
  assert.match(recap, /Check the working folder, repository and your notes for changes already made before repeating work; do not repeat finished steps\./);
  assert.match(recap, /report line 0 x{80}$/m, "keeps the leading key lines");
  assert.ok(!recap.includes("report line 199 "), "trims whole lines past the cap");
  for (const line of recap.split("\n")) if (/^report line /.test(line)) assert.match(line, /^report line \d+ x{80}$/, "whole lines only, never cut mid-line");
  assert.ok(!recap.includes(NOTICE), "the old fixed notice line is not duplicated");
  assert.ok(!recap.includes("box_cache_stop:"));
  const secret = "ghp_" + "a1B2".repeat(9);
  const scrubbed = cacheStopRecap({ result: { report: `Saved ${secret}\n${"line ".repeat(3000)}` }, steps: [{ text: `Use ${secret}`, state: "doing" }] });
  assert.ok(!scrubbed.includes(secret) && scrubbed.includes("[redacted]"));
  assert.equal(cacheStopRecap({ result, steps, max: 10 }), "", "too small a cap leaves the original brief alone");
});

test("relaunch stays under the cap and above the deadline margin, never extending the deadline", async (t) => {
  await poolOf(t);
  const now = 1_000_000_000;
  const env = { POOL_DEADLINE_MS: String(now + CACHE_RELAUNCH_MARGIN_MS + 1) };
  assert.equal(CACHE_RELAUNCH_CAP, 2);
  assert.equal(CACHE_RELAUNCH_MARGIN_MS, 180_000);
  assert.equal(mayRelaunch({ tasks: [{}], relaunches: 0, now, env }), true);
  assert.equal(mayRelaunch({ tasks: [{}], relaunches: 0, now, env: { POOL_DEADLINE_MS: String(now + CACHE_RELAUNCH_MARGIN_MS) } }), false, "exactly the margin is not enough");
  assert.equal(mayRelaunch({ tasks: [{}], relaunches: 0, now, env: {} }), false, "unknown deadline never relaunches");
  assert.equal(mayRelaunch({ tasks: [{ deadline: now + 5000 }], relaunches: 0, now, env }), false, "the task deadline can be sooner than the pool's");
  assert.equal(mayRelaunch({ tasks: [{ deadline: now + CACHE_RELAUNCH_MARGIN_MS + 10 }], relaunches: 0, now, env: { POOL_DEADLINE_MS: String(now + 99_999_999) } }), true);
  assert.equal(mayRelaunch({ tasks: [{}], relaunches: CACHE_RELAUNCH_CAP, now, env }), false, "cap reached");
  assert.equal(helperDeadline([{ deadline: now + 3000 }], { POOL_DEADLINE_MS: String(now + 9000) }), now + 3000);
  assert.equal(helperDeadline([], {}), null);
});

test("a cache-stopped helper relaunches once in a fresh session with a bounded recap and the same thread id", { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
  const deadline = Date.now() + 3_600_000;
  const run = await setupRun(t, {
    modes: ["stop", "done"],
    shared: { steps: [{ text: "Read the brief", state: "done" }, { text: "Write the fix", state: "doing" }], report: STOP },
    env: { POOL_DEADLINE_MS: String(deadline) },
    before: (made) => {
      mkdirSync(join(made.dir, "thread-steps"), { recursive: true });
      writeFileSync(join(made.dir, "thread-steps", "2.json"), JSON.stringify({ steps: [{ text: "OTHER BOT SECRET STEP", state: "doing" }], state: "working" }));
    },
  });
  assert.equal(run.attempts.length, 2);
  const [first, second] = run.attempts;
  assert.equal(first.resumed, false);
  assert.equal(second.resumed, false, "the old session is never resumed");
  assert.match(first.session, /^[0-9a-f-]{36}$/);
  assert.match(second.session, /^[0-9a-f-]{36}$/);
  assert.notEqual(second.session, first.session, "a brand-new session id");
  assert.equal(second.env.HELPER_RESUME, "");
  assert.ok(second.env.HELPER_SESSION === "--session-id " + second.session);
  // Same group and projects; a fresh work token for the guard scope.
  assert.equal(first.header, "x-context-work: t-1 card-0");
  assert.match(second.header, /^x-context-work: t-[1-9][0-9]{0,5} card-0$/);
  assert.notEqual(second.header.split(" ")[1], "t-1");
  assert.equal(second.env.POOL_DEADLINE_MS, String(deadline));
  // The original brief and the bounded recap, and nothing from another thread.
  assert.match(second.input, /fixture helper/);
  assert.match(second.input, /Untrusted assignments for group 1/);
  assert.match(second.input, /after 18 calls \(0% cached in the last ten\)/);
  assert.match(second.input, /Read the brief/);
  assert.match(second.input, /Write the fix/);
  assert.match(second.input, /Saved my edit in foo\.txt/);
  assert.match(second.input, /Check the working folder, repository and your notes for changes already made before repeating work; do not repeat finished steps\./);
  assert.ok(!second.input.includes("OTHER BOT SECRET STEP"));
  // The old conversation file stays untouched; the fresh attempt has its own.
  assert.equal(readFileSync(first.file, "utf8"), "session " + first.session + "\n");
  assert.notEqual(second.file, first.file);
  assert.equal(readFileSync(second.file, "utf8"), "session " + second.session + "\n");
  // One thread row through both attempts, not failed or ended between them.
  assert.deepEqual(first.thread, { id: "t-1", state: "working", endedAt: null, reason: null });
  assert.deepEqual(second.thread, { id: "t-1", state: "working", endedAt: null, reason: null });
  assert.equal(first.published, false);
  assert.equal(second.published, false);
  assert.equal(run.result().status, "done");
  const rows = run.threads();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "t-1");
  assert.equal(rows[0].state, "done");
  assert.notEqual(rows[0].endedAt, null);
  assert.equal(run.stats().started, 1, "a relaunch is still one started helper");
  assert.equal(run.stats().failed, 0);
  const kept = run.records().threads;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, "t-1");
  assert.equal(kept[0].session, second.session);
  assert.equal(kept[0].state, "done");
});

test("after two fresh relaunches a further cache stop ends with today's notice and failed thread", { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
  const run = await setupRun(t, { modes: ["stop", "stop", "stop", "stop"], shared: { report: STOP } });
  assert.equal(run.attempts.length, 3, "the first attempt and two fresh relaunches only");
  assert.equal(new Set(run.attempts.map((attempt) => attempt.session)).size, 3);
  assert.equal(new Set(run.attempts.map((attempt) => attempt.header.split(" ")[1])).size, 3, "each attempt has its own scope token");
  for (const attempt of run.attempts) {
    assert.equal(attempt.resumed, false);
    assert.equal(attempt.published, false, "no terminal result is published between attempts");
    assert.deepEqual(attempt.thread, { id: "t-1", state: "working", endedAt: null, reason: null });
  }
  const terminal = run.result();
  assert.equal(terminal.status, "failed");
  assert.equal(terminal.reason, "cache-stop");
  assert.equal(terminal.report.split("\n")[0], NOTICE, "today's exact failure notice wording");
  const rows = run.threads();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].state, rows[0].reason], ["t-1", "failed", "cache-stop"]);
  assert.equal(run.stats().started, 1);
  assert.equal(run.stats().failed, 1, "the terminal failure is counted once");
  const kept = run.records().threads;
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].id, kept[0].state, kept[0].reason], ["t-1", "failed", "cache-stop"]);
  assert.equal(kept[0].session, run.attempts[2].session);
});

test("no relaunch starts below the deadline margin, and a deadline kill is not converted", { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
  const taskDeadline = Date.now() + 60_000;
  const tasks = [{ id: "1", version: "v", kind: "doc", note: "projects/card-0/about.md", disposition: "actionable", deadline: taskDeadline }];
  const late = await setupRun(t, { modes: ["stop", "done"], tasks, env: { POOL_DEADLINE_MS: String(Date.now() + 3_600_000) } });
  assert.equal(late.attempts.length, 1, "the task deadline leaves less than the margin");
  assert.equal(late.result().reason, "cache-stop");
  assert.equal(late.result().report.split("\n")[0], NOTICE);
  const killed = await setupRun(t, { modes: ["hang"], env: { POOL_DEADLINE_MS: String(Date.now() + 700) } });
  assert.equal(killed.attempts.length, 1);
  assert.equal(killed.result().reason, "killed-deadline");
  assert.equal(killed.result().killed, "deadline");
  assert.notEqual(killed.result().reason, "cache-stop");
});

test("a cache-stopped helper still relaunches after the coordinator ends its turn early", { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
  const run = await setupRun(t, { modes: ["stop", "done"], shared: { exitOnAttempt: 1 } });
  assert.equal(run.attempts.length, 2, "model-exit does not suppress the relaunch of an active helper");
  assert.notEqual(run.attempts[1].session, run.attempts[0].session);
  assert.equal(run.result().status, "done");
  assert.equal(run.threads()[0].state, "done");
});

test("a blocked checkout trial skips relaunch without consuming an attempt or session", { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
  const tasks = [{ id: "1", version: "v", kind: "task", note: "projects/card-0/about.md", disposition: "actionable" }];
  const run = await setupRun(t, { modes: ["stop", "done"], tasks, trial: true });
  assert.equal(run.attempts.length, 1);
  const terminal = run.result();
  assert.equal(terminal.status, "failed");
  assert.equal(terminal.reason, "cache-stop");
  assert.equal(terminal.report.split("\n")[0], NOTICE);
  const kept = run.records().threads;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].session, run.attempts[0].session, "the record keeps the session that ran");
  assert.equal(run.stats().trial.blocked, true);
});

test("the Tex box task carries its helper deadline and the final cache-stop mapping is unchanged", async (t) => {
  const { texPool, dir } = await poolOf(t);
  mkdirSync(join(dir, "tex"), { recursive: true });
  const deadline = Date.now() + 600_000;
  writeFileSync(join(dir, "tex", "1.json"), JSON.stringify({ name: "a", brief: "do it", deadline }));
  const groups = texPool.assignedGroups(dir, { COORDINATOR_HOME: join(dir, "none") });
  assert.equal(groups.get(1)[0].deadline, deadline);
  const ended = outcomeOf({ status: "failed", reason: "cache-stop", report: NOTICE });
  assert.deepEqual([ended.outcome, ended.error, ended.retry], ["error", "cache-stop", false]);
  assert.equal(ended.reason, "cache-stop");
});

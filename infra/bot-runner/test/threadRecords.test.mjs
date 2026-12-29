// SUPA-325: what the box keeps of a coordinator's old threads (`threadRecords.mjs`), and how they are found again.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { callTool } from "../src/coordinatorTools.mjs";
import { harnesses } from "../src/harnesses.js";
import { orchestrationEnv, runEnvOf } from "../src/scripts.js";
import { KEEP_MS, MAX_RECORDS, closedFor, currentOf, earlierThreads, findRecords, have, pack, placeClaudeSession, readRecords, recordsOn, threadRecords, unpackLine } from "../src/threadRecords.mjs";

const NOW = Date.UTC(2027, 0, 12, 14);
function home(t, harness = "claude-code") {
  const base = mkdtempSync(join(tmpdir(), "thread-records-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return { HOME: base, COORDINATOR_HOME: join(base, ".coordinator"), COORDINATOR: "1", HELPER_HARNESS: harness };
}
const talk = (env, session, lines = ['{"type":"user"}']) => {
  const file = join(env.HOME, ".claude/projects/-home-bot-work", session + ".jsonl");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((line) => line + "\n").join(""));
  return file;
};
const run = (env, tasks, { group = readRecords(env.COORDINATOR_HOME).last + 1, now = NOW, result = { status: "done", report: "Merged it." }, row } = {}) => {
  const record = threadRecords(env, () => now).open({ group, model: "m", tasks });
  const { session } = readRecords(env.COORDINATOR_HOME).threads.at(-1);
  if (result) record.end(result, row);
  return { ...record, id: "t-" + group, sessionId: session };
};
const packed = (env, known) => { const rows = []; pack(env, known, (line) => rows.push(JSON.parse(line))); return rows; };

test("a new thread names its session, and a reopened one resumes it under a new number", (t) => {
  const env = home(t);
  const first = run(env, [{ name: "Card lookup", description: "Finds a card by its title.", brief: "Build it" }]);
  assert.equal(first.env.HELPER_SESSION, "--session-id " + first.sessionId);
  assert.equal(first.prompt, "");
  talk(env, first.sessionId);
  const second = run(env, [{ name: "Card lookup", brief: "Once more", resume: "t-1" }]);
  assert.equal(second.env.HELPER_SESSION, "--resume " + first.sessionId);
  assert.match(second.prompt, /thread t-1.*you are thread t-2 now/s);
  assert.equal(currentOf(readRecords(env.COORDINATOR_HOME).threads, "t-1").id, "t-2");
  // Its conversation is gone: it starts over and never resumes what isn't there.
  rmSync(join(env.HOME, ".claude"), { recursive: true });
  const third = run(env, [{ name: "Card lookup", brief: "Again", resume: "t-2" }]);
  assert.match(third.env.HELPER_SESSION, /^--session-id /);
  assert.notEqual(third.sessionId, first.sessionId);
});

test("the record wrapper exposes the session UUID, not just the Codex setter method", (t) => {
  const env = home(t);
  const record = threadRecords(env, () => NOW).open({ group: 1, model: "m", tasks: [{ name: "Code" }] });
  const { session } = readRecords(env.COORDINATOR_HOME).threads.at(-1);
  assert.equal(typeof record.session, "function", "session(id) remains the Codex setter");
  assert.equal(record.sessionId, session, "the Claude resume path uses the UUID");
  assert.match(record.sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test("a resumed Claude session follows its helper into the new worktree cwd", (t) => {
  const env = home(t);
  const first = run(env, [{ name: "Code" }]);
  const oldFile = talk(env, first.sessionId);
  assert.equal(placeClaudeSession(first.sessionId, "/home/bot/work/.helper-worktrees/wt-2/context", env), true);
  assert.equal(existsSync(oldFile), false);
  const cwd = "-home-bot-work--helper-worktrees-wt-2-context";
  assert.equal(existsSync(join(env.HOME, ".claude/projects", cwd, first.sessionId + ".jsonl")), true);
  assert.equal(closedFor({ harness: "claude-code", session: first.sessionId }, env), null);
});

test("the shipped commands take the session as the harness wants it, and are as before without one", () => {
  assert.match(harnesses["claude-code"].helper, /^claude -p \$\{HELPER_SESSION:-\} /);
  assert.match(harnesses.codex.helper, /^codex exec \$\{HELPER_RESUME:-\} .*\$\{HELPER_EPHEMERAL---ephemeral\}.*\$\{HELPER_SESSION:-\} -$/s);
});

test("a Codex thread keeps its rollout in the kept folder, under the id Codex chose", (t) => {
  const env = { ...home(t, "codex") };
  env.CODEX_HOME = join(env.HOME, "codex-run");
  mkdirSync(env.CODEX_HOME);
  const first = run(env, [{ name: "Look" }], { result: null });
  assert.deepEqual(first.env, { HELPER_EPHEMERAL: "" });
  assert.ok(lstatSync(join(env.CODEX_HOME, "sessions")).isSymbolicLink());
  const session = "0199aaaa-2222-7333-8444-555555555555";
  first.session("../../etc/passwd");
  first.session(session);
  first.end({ status: "done" });
  mkdirSync(join(env.CODEX_HOME, "sessions/2027/01/12"), { recursive: true });
  writeFileSync(join(env.CODEX_HOME, `sessions/2027/01/12/rollout-2027-01-12T14-00-00-${session}.jsonl`), "{}\n");
  const second = run(env, [{ name: "Look", resume: "t-1" }]);
  assert.deepEqual(second.env, { HELPER_EPHEMERAL: "", HELPER_RESUME: "resume", HELPER_SESSION: session });
  // And it comes back into a fresh box whose Codex home is new.
  const row = packed(env, {}).find((each) => each.name === session);
  const fresh = { ...home(t, "codex") };
  unpackLine(fresh, JSON.stringify(row));
  assert.deepEqual(closedFor({ harness: "codex", session }, fresh), null);
});

test("numbers go on across runs, and a thread a dead run left open is ended", (t) => {
  const env = home(t);
  run(env, [{ name: "One" }], { result: null });
  run(env, [{ name: "Two" }]);
  const { last, threads } = readRecords(env.COORDINATOR_HOME);
  assert.equal(last, 2);
  assert.deepEqual(threads.map(({ id, state, reason }) => [id, state, reason]), [["t-1", "failed", "cut-off"], ["t-2", "done", undefined]]);
});

test("old records go with their conversations, and one still named by a newer record stays", (t) => {
  const env = home(t);
  const old = run(env, [{ name: "Old" }]);
  const kept = run(env, [{ name: "Kept" }]);
  const [oldFile, keptFile] = [old, kept].map((each) => talk(env, each.sessionId));
  run(env, [{ name: "Kept", resume: "t-2" }], { now: NOW + KEEP_MS + 1 });
  assert.deepEqual([existsSync(oldFile), existsSync(keptFile)], [false, true]);
  assert.deepEqual(readRecords(env.COORDINATOR_HOME).threads.map((each) => each.id), ["t-3"]);
  const many = Array.from({ length: MAX_RECORDS + 5 }, (_, i) => ({ id: `t-${i + 1}`, name: "N", startedAt: NOW, endedAt: NOW, harness: "claude-code", session: null }));
  writeFileSync(join(env.COORDINATOR_HOME, "thread-records.json"), JSON.stringify({ last: many.length, threads: many }));
  run(env, [{ name: "One more" }]);
  assert.equal(readRecords(env.COORDINATOR_HOME).threads.length, MAX_RECORDS);
});

test("search matches every word over the whole of a conversation, newest first, each shown once", (t) => {
  const env = home(t);
  const first = run(env, [{ name: "Card lookup", description: "Finds a card by its title.", note: "projects/cards/about.md", thread: "t_a" }], { row: { state: "review", pr: "acme/app#7" } });
  talk(env, first.sessionId);
  run(env, [{ name: "Export", description: "Keeps the CSV header." }]);
  run(env, [{ name: "Card again", resume: "t-1" }]);
  const { threads } = readRecords(env.COORDINATOR_HOME);
  const ids = (query) => findRecords(threads, query).threads.map(({ record, was }) => [record.id, ...was]);
  assert.deepEqual(ids(""), [["t-3", "t-1"], ["t-2"]]);
  assert.deepEqual(ids("TITLE card"), [["t-3", "t-1"]]);
  assert.deepEqual(ids("app#7"), [["t-3", "t-1"]]);
  assert.deepEqual(ids("card header"), []);
  assert.equal(findRecords(threads, "", { max: 1 }).more, 1);
  assert.equal(earlierThreads(env.COORDINATOR_HOME).get("projects/cards/about.md#t_a"), "t-1");
});

test("nothing secret is in a record or leaves the box, and what a model signed is whole or left out", (t) => {
  const env = home(t);
  const token = "ghp_" + "a1B2".repeat(9);
  const { sessionId } = run(env, [{ name: "Look", description: `Uses ${token}`, brief: `token=${token}` }], { result: { status: "done", report: `Saw ${token}` } });
  const signature = "Eq" + "c2lnbmVk".repeat(12);
  talk(env, sessionId, [
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: `export GH=${token}` }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "plain", signature }, { type: "thinking", thinking: `it is ${token}`, signature }, { type: "text", text: "ok" }, { type: "tool_use", id: "x", input: { password: "hunter2222", max_tokens: "two" } }] }, sessionId }),
    "half a line " + token,
  ]);
  const out = packed(env, {});
  const all = out.filter((row) => row.data).map((row) => gunzipSync(Buffer.from(row.data, "base64")).toString("utf8"));
  assert.equal(all.length, 2);
  assert.ok(!all.join("").includes(token));
  const said = JSON.parse(all[1].split("\n")[1]);
  assert.equal(said.sessionId, sessionId, "its own id is what it is resumed by");
  assert.deepEqual(said.message.content, [{ type: "thinking", thinking: "plain", signature }, { type: "text", text: "ok" },
    { type: "tool_use", id: "x", input: { password: "[redacted]", max_tokens: "two" } }]);
  assert.ok(!readFileSync(join(env.COORDINATOR_HOME, "thread-records.json"), "utf8").includes(token));
});

test("pack sends an ended conversation once and a running one again when it grew", (t) => {
  const env = home(t);
  const { sessionId } = run(env, [{ name: "Look" }], { result: null });
  talk(env, sessionId);
  const stamps = (rows) => Object.fromEntries(rows.filter((row) => row.name).map((row) => [row.name, row.stamp]));
  const known = stamps(packed(env, {}));
  assert.deepEqual(Object.keys(known).sort(), [sessionId, "records"].sort());
  assert.deepEqual(packed(env, known), [{ sessions: [sessionId] }]);
  talk(env, sessionId, ["{}", "{}"]);
  assert.equal(packed(env, known).at(-1).lines, 2);
});

test("a copy that comes back never leaves its folder, and never replaces a longer conversation or a newer record", (t) => {
  const env = home(t);
  const { sessionId } = run(env, [{ name: "Look" }]);
  const file = talk(env, sessionId, ["{}", "{}", "{}"]);
  const line = (fields) => JSON.stringify({ name: sessionId, harness: "claude-code", path: `p/${sessionId}.jsonl`, lines: 9, data: gzipSync("evil\n").toString("base64"), ...fields });
  for (const path of [`../../../${sessionId}.jsonl`, `/etc/${sessionId}.jsonl`, `p/../../${sessionId}.jsonl`, "p/authorized_keys.jsonl", `${sessionId}.jsonl`]) unpackLine(env, line({ path }));
  unpackLine(env, line({ harness: "sh" }));
  unpackLine(env, line({ path: `-home-bot-work/${sessionId}.jsonl`, lines: 2 }));
  assert.equal(readFileSync(file, "utf8"), "{}\n{}\n{}\n");
  assert.deepEqual(have(env), { [sessionId]: 3 });
  assert.ok(!existsSync(join(env.HOME, ".claude/projects/p")));
  const old = { last: 7, threads: [{ id: "t-1", name: "Old name", startedAt: 1 }, { id: "t-4", name: "From before", startedAt: 1, endedAt: 2 }] };
  unpackLine(env, JSON.stringify({ name: "records", data: gzipSync(JSON.stringify(old)).toString("base64") }));
  const now = readRecords(env.COORDINATOR_HOME);
  assert.deepEqual([now.last, now.threads.map((each) => each.name)], [7, ["Look", "From before"]]);
});

test("reopening says plainly when the conversation is gone, and starts from the old brief and result", async (t) => {
  const env = home(t);
  run(env, [{ name: "Card lookup", description: "Finds a card.", brief: "Build the lookup" }], { row: { state: "review", pr: "acme/app#7" } });
  const calls = [];
  const work = async (args) => { calls.push(args); return { ok: true, out: JSON.stringify(args[0] === "thread" ? { dispatched: [2] } : { threads: [], people: [], work: [] }) }; };
  const tool = (name, args) => callTool(name, args, { dir: env.HOME, env, work });
  const said = await tool("resume_thread", { thread: "t-1", message: "Now by number too", keys: ["a:1"] });
  assert.match(said.text, /not the old conversation, because its conversation was not kept/);
  const [, , , brief, ...rest] = calls.at(-1);
  assert.match(brief, /Now by number too.*Its brief was: Build the lookup.*Its result: Merged it\..*acme\/app#7/s);
  assert.deepEqual(rest, ["about=Finds a card.", "a:1"]);
  assert.match((await tool("find_threads", { words: "lookup" })).text, /"conversation":"gone: its conversation was not kept"/);
  assert.equal((await tool("resume_thread", { thread: "t-9", message: "x" })).ok, false);
  assert.equal(closedFor({ harness: "codex", session: null }, env), "it ran on another model provider");
  assert.match((await callTool("find_threads", {}, { dir: env.HOME, env: { ...env, THREAD_RESUME: "0" }, work })).text, /aren't kept/);
});

test("only a coordinator's run keeps threads, and THREAD_RESUME turns it off", (t) => {
  const env = home(t);
  assert.equal(recordsOn(env), true);
  for (const off of [{ COORDINATOR: "0" }, { THREAD_RESUME: "0" }, { HELPER_HARNESS: "antigravity" }, { COORDINATOR_HOME: "" }]) {
    assert.equal(recordsOn({ ...env, ...off }), false);
    assert.deepEqual(threadRecords({ ...env, ...off }).open({ group: 1, tasks: [{}] }).env, {});
  }
  const given = (worker) => runEnvOf({}, orchestrationEnv(harnesses["claude-code"], { bot: "example" }, {}, true), worker).THREAD_RESUME;
  assert.deepEqual([given({}), given({ THREAD_RESUME: "off" })], ["1", "0"]);
});

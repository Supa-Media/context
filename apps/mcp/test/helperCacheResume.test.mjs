/**
 * Gateway-side cache-stop auto-resume for helper threads (SUPA-367): an eligible stop records an internal
 * `cacheStopped`, keeps the cancel and the `limit` continuation with its session; every other stop stays terminal;
 * the next helper part drops `resumeSession` and carries a bounded saved-work recap. Every value is synthetic.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stopAgent, trackAgent } from "../src/workspaceStore/helperCache.js";
import { serveBotRows } from "../src/workspaceStore/botSpend.js";
import { protocol } from "./machineWorld.mjs";
import { setup } from "./machineBotHelpersWorld.mjs";
import { logged, WS } from "./texBotWorld.mjs";

const USE = { part: "helper", fresh: 30000, cacheWrite: 0, cacheRead: 0, output: 1 };
/** Fifteen settled calls under the 50% floor trip the window once. */
function track(s, runId, calls = 15) {
  const store = { machines: s.w.machines, machineSockets: s.w.sockets, areaRoutines: { bots: { agentCacheFloor: () => 50 } } };
  let answer = null;
  for (let n = 0; n < calls; n += 1) answer = trackAgent(store, runId, USE);
  return { store, answer };
}

async function start(s, fields) {
  const said = await s.ask("assign", s.helper(fields));
  assert.equal(said.ok, true, JSON.stringify(said));
  return said;
}

const session = (s, runId, id) => s.w.frame(s.servers.mac_nora, { type: "session", runId, session: id });
const ended = (s, runId) => s.w.frame(s.servers.mac_nora, { type: "result", runId, outcome: "cancelled", wallMs: 5 });

test("an eligible helper cache stop records cacheStopped, cancels, and ends limit with its session", async () => {
  const s = await setup();
  const { runId } = await start(s, { system: "Who you are.", brief: "Count the receipts." });
  await session(s, runId, "sess_1");
  await s.w.frame(s.servers.mac_nora, { type: "step", runId, seq: 1, tool: "Read", target: "notes/a.md", at: s.w.clock.at + 1 });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId, seq: 2, kind: "text", text: "I read the file.", at: s.w.clock.at + 2 });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId, seq: 3, kind: "thinking", text: "private thought", at: s.w.clock.at + 3 });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId, seq: 4, kind: "text", text: "Next I will edit it.", at: s.w.clock.at + 4 });
  const { store, answer } = track(s, runId);
  assert.deepEqual(answer, { calls: 15, percent: 0 });
  const stopped = s.w.machines.run(runId);
  assert.deepEqual(stopped.cacheStopped, { calls: 15, percent: 0, at: s.w.clock.at });
  assert.ok(stopped.stoppedAt);
  assert.equal(stopped.cacheStop, undefined);
  const { lines } = await logged(() => stopAgent(store, runId));
  const stopLine = lines.map((line) => JSON.parse(line)).find((line) => line.event === "helper_cache_stop");
  assert.deepEqual([stopLine?.calls, stopLine?.percent], [15, 0]);
  assert.deepEqual(s.sent().at(-1), { type: "cancel", runId, reason: "stopped" });
  await ended(s, runId);
  const run = s.w.machines.run(runId);
  assert.equal(run.state, "ended");
  assert.equal(run.result.outcome, "limit");
  assert.equal(run.result.session, "sess_1");
  assert.equal(run.session, "sess_1");
  assert.equal(run.steps.length, 1);
  assert.equal(run.said.length, 3);
  assert.equal(run.progressAt, s.w.clock.at);
  // The internal row keeps the marker; `/agent/machine/run` never serializes it or the private cancel flag.
  const raw = await s.w.call("ws.machine.run", { runId });
  assert.equal(raw.run.cacheStopped.calls, 15);
  assert.equal(raw.run.cacheStopCancel, true);
  const { run: shown } = await s.ask("run", { workspaceId: WS, runId });
  assert.equal(shown.cacheStopped, undefined);
  assert.equal(shown.cacheStopCancel, undefined);
  assert.equal(shown.cacheStop, undefined);
  assert.equal(shown.result.outcome, "limit");
  assert.equal(shown.result.session, "sess_1");
  assert.equal(shown.lastProgressAt, s.w.clock.at);
});

test("a turn, missing session, late deadline or part 200 keeps the terminal cache-stop", async () => {
  // A coordinator turn never auto-resumes.
  const turn = await setup();
  const t = await start(turn, { system: "Who you are.", brief: "Turn." });
  await session(turn, t.runId, "sess_t");
  turn.w.machines.update(t.runId, { turn: { id: "coordinator" } });
  const stoppedTurn = track(turn, t.runId);
  assert.ok(stoppedTurn.answer);
  assert.equal(turn.w.machines.run(t.runId).cacheStopped, undefined);
  assert.deepEqual(turn.w.machines.run(t.runId).cacheStop, { calls: 15, percent: 0 });
  await stopAgent(stoppedTurn.store, t.runId);
  await ended(turn, t.runId);
  assert.equal(turn.w.machines.run(t.runId).result.outcome, "cancelled");
  const { run: turnRun } = await turn.ask("run", { workspaceId: WS, runId: t.runId });
  assert.deepEqual(turnRun.cacheStop, { calls: 15, percent: 0 });

  // No session yet: Tex could not continue the part.
  const bare = await setup();
  const b = await start(bare, { system: "Who you are.", brief: "No session." });
  const stoppedBare = track(bare, b.runId);
  assert.ok(stoppedBare.answer);
  assert.equal(bare.w.machines.run(b.runId).cacheStopped, undefined);
  assert.deepEqual(bare.w.machines.run(b.runId).cacheStop, { calls: 15, percent: 0 });

  // Less than the deadline margin left: Tex would read it too late.
  const late = await setup();
  const l = await start(late, { system: "Who you are.", brief: "Late.", deadline: late.w.clock.at + 120_000 });
  await session(late, l.runId, "sess_late");
  const stoppedLate = track(late, l.runId);
  assert.ok(stoppedLate.answer);
  assert.equal(late.w.machines.run(l.runId).cacheStopped, undefined);
  assert.deepEqual(late.w.machines.run(l.runId).cacheStop, { calls: 15, percent: 0 });

  // Tex does not continue past part 200.
  const max = await setup();
  const m = await start(max, { part: 200, system: "Who you are.", brief: "Last part." });
  await session(max, m.runId, "sess_200");
  const stoppedMax = track(max, m.runId);
  assert.ok(stoppedMax.answer);
  assert.equal(max.w.machines.run(m.runId).cacheStopped, undefined);
  assert.deepEqual(max.w.machines.run(m.runId).cacheStop, { calls: 15, percent: 0 });
});

test("a third and fourth cache-stopped part in one job keep continuing in fresh parts with a bounded recap", async () => {
  const s = await setup();
  const brief = "Finish the task.";
  const fields = { jobId: "thread_cap", system: "Who you are.", brief };
  let said = await start(s, { ...fields, part: 1 });
  await session(s, said.runId, "s1");
  await stopAgent(track(s, said.runId).store, said.runId);
  await ended(s, said.runId);
  const first = s.w.machines.run(said.runId);
  assert.equal(first.result.outcome, "limit");
  assert.equal(first.result.session, "s1");

  // A job may keep tripping the cache guard; the 3rd and 4th stops used to be terminal.
  for (const [part, priorSession, nextSession] of [[2, "s1", "s2"], [3, "s2", "s3"], [4, "s3", "s4"]]) {
    said = await start(s, { ...fields, part, resumeSession: priorSession });
    const frame = s.sent().at(-1);
    assert.equal(frame.type, "assign");
    assert.equal(frame.resumeSession, undefined);
    assert.ok(frame.brief.startsWith(`${brief}\n\n`));
    assert.match(frame.brief, /Context stopped the earlier part for low prompt cache use after 15 calls \(0% cached over the last 10 calls\)\./);
    assert.ok(frame.brief.length <= 32_000);
    assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);

    await session(s, said.runId, nextSession);
    const { store, answer } = track(s, said.runId);
    assert.deepEqual(answer, { calls: 15, percent: 0 });
    const stopped = s.w.machines.run(said.runId);
    assert.deepEqual(stopped.cacheStopped, { calls: 15, percent: 0, at: s.w.clock.at });
    assert.equal(stopped.cacheStop, undefined);
    const { lines } = await logged(() => stopAgent(store, said.runId));
    const stopLine = lines.map((line) => JSON.parse(line)).find((line) => line.event === "helper_cache_stop");
    assert.deepEqual([stopLine?.calls, stopLine?.percent], [15, 0]);
    assert.deepEqual(s.sent().at(-1), { type: "cancel", runId: said.runId, reason: "stopped" });
    await ended(s, said.runId);
    const run = s.w.machines.run(said.runId);
    assert.equal(run.state, "ended");
    assert.equal(run.result.outcome, "limit");
    assert.equal(run.result.session, nextSession);
  }
});

test("the next helper part drops resumeSession and appends a bounded saved-work recap", async () => {
  const s = await setup();
  const brief = "Finish the report.";
  const first = await start(s, { jobId: "thread_recap", part: 1, system: "Who you are.", brief });
  await session(s, first.runId, "sess_old");
  await s.w.frame(s.servers.mac_nora, { type: "step", runId: first.runId, seq: 1, tool: "Read", action: "read", target: "notes/report.md", at: s.w.clock.at });
  await s.w.frame(s.servers.mac_nora, { type: "step", runId: first.runId, seq: 2, tool: "Bash", action: "git status", at: s.w.clock.at });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId: first.runId, seq: 3, kind: "text", text: "I read the report.", at: s.w.clock.at });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId: first.runId, seq: 4, kind: "thinking", text: "do not include this thought", at: s.w.clock.at });
  await s.w.frame(s.servers.mac_nora, { type: "said", runId: first.runId, seq: 5, kind: "text", text: "Next I will edit it.", at: s.w.clock.at });
  await stopAgent(track(s, first.runId).store, first.runId);
  await ended(s, first.runId);
  const { answer: second, lines } = await logged(() => s.ask("assign", s.helper({ jobId: "thread_recap", part: 2, system: "Who you are.", brief, resumeSession: "sess_old" })));
  assert.equal(second.ok, true, JSON.stringify(second));
  const frame = s.sent().at(-1);
  assert.equal(frame.type, "assign");
  assert.equal(frame.resumeSession, undefined);
  assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);
  assert.ok(frame.brief.startsWith(`${brief}\n\n`));
  assert.match(frame.brief, /Context stopped the earlier part for low prompt cache use after 15 calls \(0% cached over the last 10 calls\)\./);
  assert.match(frame.brief, /- Read read notes\/report\.md/);
  assert.match(frame.brief, /- Bash git status/);
  assert.match(frame.brief, /- I read the report\./);
  assert.match(frame.brief, /- Next I will edit it\./);
  assert.ok(!frame.brief.includes("do not include this thought"));
  assert.match(frame.brief, /Check the working folder\/repository and your notes for changes already made before repeating work; do not repeat finished steps\.$/);
  assert.ok(frame.brief.length <= 32_000);
  const row = s.w.machines.run(second.runId);
  assert.equal(row.session, null);
  assert.equal(row.resumed, false);
  const resume = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((line) => line?.event === "helper_cache_resume");
  assert.deepEqual([resume?.calls, resume?.percent, resume?.steps, resume?.said, resume?.priorRunId], [15, 0, 2, 2, first.runId]);
  assert.ok(!lines.join("\n").includes("report.md"), "no brief or step text in logs");
});

test("a long brief stays whole and recap lines are trimmed to the 32,000-char Assign limit", async () => {
  const s = await setup();
  const first = await start(s, { jobId: "thread_long", part: 1, system: "Who you are.", brief: "Do the work." });
  await session(s, first.runId, "sess_long");
  for (let n = 1; n <= 30; n += 1) await s.w.frame(s.servers.mac_nora, { type: "said", runId: first.runId, seq: n, kind: "text", text: `${n} ${"word ".repeat(790)}`, at: s.w.clock.at });
  await stopAgent(track(s, first.runId).store, first.runId);
  await ended(s, first.runId);
  const brief = "Keep this exact brief. ".repeat(900);
  const second = await s.ask("assign", s.helper({ jobId: "thread_long", part: 2, system: "Who you are.", brief, resumeSession: "sess_long" }));
  assert.equal(second.ok, true, JSON.stringify(second));
  const frame = s.sent().at(-1);
  assert.equal(frame.resumeSession, undefined);
  assert.ok(frame.brief.length <= 32_000);
  assert.ok(frame.brief.startsWith(brief));
  assert.ok(frame.brief.includes("Earlier last words:"));
  assert.ok(frame.brief.includes("Check the working folder/repository"));
  assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);

  // No room even for the recap: the original brief is sent intact and the old session is still not resumed.
  const other = await setup();
  const p1 = await start(other, { jobId: "thread_full", part: 1, system: "Who you are.", brief: "First." });
  await session(other, p1.runId, "sess_full");
  await stopAgent(track(other, p1.runId).store, p1.runId);
  await ended(other, p1.runId);
  const full = "word ".repeat(6398);
  const p2 = await start(other, { jobId: "thread_full", part: 2, system: "Who you are.", brief: full, resumeSession: "sess_full" });
  assert.equal(p2.ok, true);
  const fullFrame = other.sent().at(-1);
  assert.equal(fullFrame.resumeSession, undefined);
  assert.equal(fullFrame.brief, full);
});

test("without a cache-stopped earlier part the assign keeps resumeSession and brief unchanged", async () => {
  const s = await setup();
  const first = await start(s, { jobId: "thread_plain", part: 1, system: "Who you are.", brief: "Keep this.", resumeSession: "session_in" });
  const frame = s.sent().at(-1);
  assert.equal(frame.resumeSession, "session_in");
  assert.equal(frame.brief, "Keep this.");
  assert.equal(s.w.machines.run(first.runId).resumed, true);
  await s.w.frame(s.servers.mac_nora, { type: "result", runId: first.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  const next = await start(s, { jobId: "thread_plain", part: 2, system: "Who you are.", brief: "Part two.", resumeSession: "session_in" });
  const nextFrame = s.sent().at(-1);
  assert.equal(nextFrame.resumeSession, "session_in");
  assert.equal(nextFrame.brief, "Part two.");
  assert.equal(s.w.machines.run(next.runId).resumed, true);
});

test("a settled Flash charge stops and resumes the eligible helper through serveBotRows without changing spend limits", async () => {
  const s = await setup();
  const { runId } = await start(s, { system: "Who you are.", brief: "Use Flash." });
  await session(s, runId, "sess_flash");
  const sql = s.w.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_flash_charges (run TEXT NOT NULL, nonce TEXT NOT NULL, bot TEXT NOT NULL, owner TEXT NOT NULL, version TEXT NOT NULL, attribution TEXT NOT NULL, started INTEGER NOT NULL, status TEXT NOT NULL, micro_usd INTEGER, finished INTEGER, PRIMARY KEY (run, nonce)) WITHOUT ROWID");
  const store = { sql, machines: s.w.machines, machineSockets: s.w.sockets, rows: { home: () => "object" }, areaRoutines: { bots: { agentCacheFloor: () => 50 } }, transact: (work) => work() };
  const judge = { clearance: "member" };
  let answer;
  let lines = [];
  for (const letter of "abcdefghijklmno") {
    const nonce = letter.repeat(22);
    sql.exec("INSERT INTO ws_flash_charges (run, nonce, bot, owner, version, attribution, started, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')", runId, nonce, "ledger", "user_nora", "v1", JSON.stringify({ part: "helper", projects: [], run: runId }), s.w.clock.at);
    const fields = { own: true, audience: "member", runId, nonce, cardId: "ledger", ownerId: "user_nora", version: "v1", bot: "ledger", act: "settle", microUsd: 1000, tokens: { fresh: 30000, cacheWrite: 0, cacheRead: 0, output: 1 } };
    const result = await logged(() => serveBotRows(store, "ws.botspend.flash", fields, judge));
    answer = result.answer;
    lines = result.lines;
  }
  assert.deepEqual(answer.cacheStop, { calls: 15, percent: 0 });
  assert.ok(lines.some((line) => JSON.parse(line).event === "helper_cache_stop"));
  const stopped = s.w.machines.run(runId);
  assert.deepEqual(stopped.cacheStopped, { calls: 15, percent: 0, at: s.w.clock.at });
  assert.ok(stopped.stoppedAt);
  assert.equal(stopped.cacheStop, undefined);
  assert.deepEqual(s.sent().at(-1), { type: "cancel", runId, reason: "stopped" });
  // The ledger and daily counts are the same normal sums, and the floor itself is untouched.
  assert.equal(sql.exec("SELECT micro_usd FROM ws_bot_spend WHERE bot = 'ledger'").toArray()[0].micro_usd, 15000);
  assert.equal(sql.exec("SELECT micro_usd FROM ws_bots_total").toArray()[0].micro_usd, 15000);
  assert.equal(store.areaRoutines.bots.agentCacheFloor(), 50);
});

test("a manual or Tex cancel of a cache-stopped part stays terminal", async () => {
  const s = await setup();
  const said = await start(s, { jobId: "thread_cancel", part: 1 });
  await session(s, said.runId, "sess_c");
  await stopAgent(track(s, said.runId).store, said.runId);
  assert.equal(s.w.machines.run(said.runId).cacheStopCancel, true);
  await s.w.call("ws.machine.cancel", { runId: said.runId, reason: "stopped" });
  await ended(s, said.runId);
  const run = s.w.machines.run(said.runId);
  assert.equal(run.state, "ended");
  assert.equal(run.result.outcome, "cancelled");
});

test("supersede and lost ends stay terminal after a cache stop", async () => {
  const a = await setup();
  const first = await start(a, { jobId: "thread_sup", part: 1 });
  await session(a, first.runId, "sess_s");
  await stopAgent(track(a, first.runId).store, first.runId);
  const second = await start(a, { jobId: "thread_sup", part: 2 });
  assert.equal(second.ok, true);
  const superseded = a.w.machines.run(first.runId);
  assert.equal(superseded.state, "ended");
  assert.equal(superseded.result.outcome, "cancelled");
  assert.equal(superseded.result.error, "superseded");

  const b = await setup();
  const lost = await start(b, { jobId: "thread_lost", part: 1 });
  await session(b, lost.runId, "sess_l");
  await stopAgent(track(b, lost.runId).store, lost.runId);
  await b.w.frame(b.servers.mac_nora, { type: "runState", askId: "ask_1", runId: lost.runId, state: "unknown" });
  const gone = b.w.machines.run(lost.runId);
  assert.equal(gone.state, "ended");
  assert.equal(gone.result.outcome, "lost");
});

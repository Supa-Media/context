// The reserved human-reply slot answers a person mid-run from a fork of the live orchestrator's session, knows the
// run's live state, and hands any directive for the run back as a steer the orchestrator acts on without replying
// again. Fake handles, ids and fixtures only.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "node:module";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { leftoverCommand, itemsOf, orchestrationEnv, runCommand } = await import("../src/scripts.js");
const { harnessOf } = await import("../src/harnesses.js");
const { CODEX, CODEX_ORCHESTRATOR } = await import("../src/codex.js");
const { promptOf } = await import("../src/prompts.js");
const { fromPerson } = await import("../src/personFirst.mjs");
const workModule = await import("../src/work.mjs");
const { WRAP_UP_MS, work, takeSteers, waitingOf } = workModule;
const plan = await import("../src/humanReplyPlan.mjs");
const {
  FORK_TIMEOUT_MS,
  KILL_GRACE_MS,
  REPLY_TIMEOUT_MS,
  RUN_WRAP_UP_MS,
  SNAPSHOT_MAX,
  STEER_NOTICE,
  STOP_WAIT_SECONDS,
  actedOf,
  finalTextOf,
  forkReplyCommandOf,
  humanReplyCommandOf,
  humanReplyPrompt,
  sessionIdOf,
  snapshotText,
  steerItemOf,
  steerOf,
} = plan;
const { cleanupFork, findRollout, orchestratorSession, processHumanItem, readLiveState, recordSession } = await import("../src/humanReply.mjs");

const MAIN_ID = "11111111-2222-4333-8444-555555555555";
const FORK_ID = "99999999-8888-4777-8666-555555555555";
const HELPER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PERSON_MAIL = { type: "mail", note: "inbox/mail/direct/pos-1--pos-3.md", thread: "t_fork1", from: "@nora", human: "1", unified: "1", version: "v1" };
const CLAUDE_INIT = JSON.stringify({ type: "system", subtype: "init", cwd: "/home/bot/work", session_id: MAIN_ID });
const CODEX_START = JSON.stringify({ type: "thread.started", thread_id: MAIN_ID });

function runDir(t) {
  const base = mkdtempSync(join(tmpdir(), "human-reply-fork-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dirs = { inbox: join(base, "human-inbox"), active: join(base, "human-active"), done: join(base, "human-done"), mainInbox: join(base, "inbox") };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  return { base, dirs };
}

function readJsonDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
}

function rollout(codexHome, id, day = "2026/12/23", stamp = "2026-12-23T10-00-00") {
  const folder = join(codexHome, "sessions", day);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `rollout-${stamp}-${id}.jsonl`);
  writeFileSync(path, JSON.stringify({ type: "session_meta", id }) + "\n");
  return path;
}

/** A fake reply command: records that it ran and its stdin, then prints `lines` and exits with `code`. */
function fake(base, name, lines, code = 0, sleepMs = 0) {
  const script = join(base, `${name}.cjs`);
  writeFileSync(script, `
    const fs = require("fs");
    let input = "";
    process.stdin.on("data", (c) => { input += c; });
    process.stdin.on("end", () => {
      fs.writeFileSync(${JSON.stringify(join(base, `${name}.ran`))}, input);
      setTimeout(() => {
        for (const line of ${JSON.stringify(lines)}) console.log(line);
        process.exit(${code});
      }, ${sleepMs});
    });
  `);
  return `node ${script}`;
}

test("fork commands resume the live session with the fresh command's restrictions, and only for a UUID", () => {
  // The fresh commands are unchanged.
  assert.equal(humanReplyCommandOf("claude-code"), 'claude -p --output-format stream-json --verbose --model "$MODEL" --mcp-config /tmp/botrun/mcp.json --strict-mcp-config --permission-mode bypassPermissions --max-turns 8 --no-session-persistence --disallowedTools Agent Task Bash Edit Write NotebookEdit');
  assert.equal(humanReplyCommandOf("codex"), 'codex exec --disable apps --disable plugins --disable enable_request_compression --json --ephemeral --skip-git-repo-check --model "$MODEL" -c \'approval_policy="never"\' -c \'sandbox_mode="read-only"\' -c \'features.multi_agent=false\' -');

  const claude = forkReplyCommandOf("claude-code", MAIN_ID);
  assert.ok(claude.startsWith(`claude -p --resume ${MAIN_ID} --fork-session `));
  assert.doesNotMatch(claude, /--no-session-persistence/);
  for (const flag of ["--output-format stream-json", "--verbose", '--model "$MODEL"', "--mcp-config /tmp/botrun/mcp.json", "--strict-mcp-config", "--permission-mode bypassPermissions", "--max-turns 8", "--disallowedTools Agent Task Bash Edit Write NotebookEdit"]) {
    assert.ok(claude.includes(flag), flag);
  }

  const codex = forkReplyCommandOf("codex", MAIN_ID);
  assert.ok(codex.startsWith("codex exec fork "));
  assert.ok(codex.endsWith(` ${MAIN_ID} -`), "options before the session id, prompt from stdin");
  for (const flag of ["--ephemeral", "--json", "--skip-git-repo-check", `sandbox_mode="read-only"`, `approval_policy="never"`, "features.multi_agent=false", "--disable apps", "--disable plugins"]) {
    assert.ok(codex.includes(flag), flag);
  }
  assert.doesNotMatch(codex, /danger-full-access|multi_agent=true/);

  for (const bad of [`${MAIN_ID}; rm -rf ~`, "$(id)", "", null, "not-a-uuid", MAIN_ID + " -"]) {
    assert.equal(forkReplyCommandOf("claude-code", bad), null, String(bad));
    assert.equal(forkReplyCommandOf("codex", bad), null, String(bad));
  }
  assert.equal(forkReplyCommandOf("antigravity", MAIN_ID), null);

  // The whole fork path, with its kill grace, fits the stop wait.
  assert.ok(FORK_TIMEOUT_MS < REPLY_TIMEOUT_MS);
  assert.ok((REPLY_TIMEOUT_MS + KILL_GRACE_MS) / 1000 <= STOP_WAIT_SECONDS);
});

test("only the main Codex orchestrator keeps its rollout; probe, helpers and the fresh reply stay ephemeral", () => {
  assert.doesNotMatch(CODEX_ORCHESTRATOR, /--ephemeral/);
  assert.match(CODEX, /--ephemeral/);
  const codex = harnessOf("codex");
  assert.match(codex.probe, /--ephemeral/);
  assert.match(codex.helper, /--ephemeral/);
  const main = codex.command(7200).split("\n").find((line) => line.includes("prompt.txt"));
  assert.ok(main.includes(CODEX_ORCHESTRATOR));
  assert.doesNotMatch(main, /--ephemeral/);
  assert.match(runCommand("codex")[2], /humanReply\.mjs/);
});

test("the orchestrator's session id comes from out.jsonl's head; a Codex rollout is found by id, never as the newest", (t) => {
  assert.equal(sessionIdOf(`noise\n${CLAUDE_INIT}\n{"type":"assistant"}`, "claude-code"), MAIN_ID);
  assert.equal(sessionIdOf(CODEX_START, "codex"), MAIN_ID);
  assert.equal(sessionIdOf(CLAUDE_INIT, "codex"), null);
  assert.equal(sessionIdOf(JSON.stringify({ type: "system", subtype: "init", session_id: "x; rm -rf /" }), "claude-code"), null);
  assert.equal(sessionIdOf("", "claude-code"), null);

  const { base } = runDir(t);
  const codexHome = join(base, "codex");
  const main = rollout(codexHome, MAIN_ID);
  // A helper's rollout, newer, in the same CODEX_HOME.
  rollout(codexHome, HELPER_ID, "2026/12/23", "2026-12-23T11-00-00");
  assert.equal(findRollout(codexHome, MAIN_ID), main);
  assert.equal(findRollout(codexHome, FORK_ID), null);
  assert.equal(findRollout(codexHome, "../../etc"), null);

  // Codex: nothing to fork before the rollout exists.
  const env = { CODEX_HOME: codexHome };
  writeFileSync(join(base, "out.jsonl"), CODEX_START + "\n");
  assert.equal(recordSession("codex", { runDir: base, env: { CODEX_HOME: join(base, "none") }, now: 1000 }), false);
  assert.equal(orchestratorSession("codex", { runDir: base, env: { CODEX_HOME: join(base, "none") } }), null);
  assert.equal(recordSession("codex", { runDir: base, env, now: 2000 }), true);
  const saved = JSON.parse(readFileSync(join(base, "orchestrator-session.json"), "utf8"));
  assert.deepEqual(saved, { harness: "codex", sessionId: MAIN_ID, rolloutPath: main, startedAt: 1000 });
  assert.deepEqual(orchestratorSession("codex", { runDir: base, env }), { harness: "codex", sessionId: MAIN_ID, rolloutPath: main });
  // Another harness's record is never used.
  assert.equal(orchestratorSession("claude-code", { runDir: base, env }), null);
});

test("Claude: the state file is written once the init event lands, and out.jsonl is the fallback", (t) => {
  const { base } = runDir(t);
  assert.equal(recordSession("claude-code", { runDir: base }), false);
  assert.equal(orchestratorSession("claude-code", { runDir: base }), null);
  writeFileSync(join(base, "out.jsonl"), CLAUDE_INIT + "\n");
  assert.deepEqual(orchestratorSession("claude-code", { runDir: base }), { harness: "claude-code", sessionId: MAIN_ID });
  assert.equal(recordSession("claude-code", { runDir: base, now: 5 }), true);
  assert.deepEqual(JSON.parse(readFileSync(join(base, "orchestrator-session.json"), "utf8")), { harness: "claude-code", sessionId: MAIN_ID, startedAt: 5 });
  // A tampered state file with a non-UUID id falls back to out.jsonl.
  writeFileSync(join(base, "orchestrator-session.json"), JSON.stringify({ harness: "claude-code", sessionId: "$(id)" }));
  assert.deepEqual(orchestratorSession("claude-code", { runDir: base }), { harness: "claude-code", sessionId: MAIN_ID });
});

test("Claude: a mid-run reply runs as a fork of the live session with the live state, and its fork session is removed", async (t) => {
  const { base, dirs } = runDir(t);
  writeFileSync(join(base, "out.jsonl"), CLAUDE_INIT + "\n");
  writeFileSync(join(base, "launched"), "");
  const home = join(base, "home");
  const project = join(home, ".claude", "projects", "-home-bot-work");
  mkdirSync(join(project, FORK_ID), { recursive: true });
  writeFileSync(join(project, `${MAIN_ID}.jsonl`), "main");
  writeFileSync(join(project, `${FORK_ID}.jsonl`), "fork");
  const forkInit = JSON.stringify({ type: "system", subtype: "init", session_id: FORK_ID });
  const seen = [];
  const file = join(dirs.inbox, "a.json");
  writeFileSync(file, JSON.stringify(PERSON_MAIL));
  const result = await processHumanItem(file, {
    harness: "claude-code",
    command: fake(base, "fresh", ['{"type":"result","is_error":false}']),
    forkCommandOf: (harness, id) => { seen.push([harness, id]); return fake(base, "fork", [forkInit, '{"type":"assistant"}', '{"type":"result","is_error":false,"result":"Answered."}']); },
    dirs,
    env: { HOME: home, PATH: process.env.PATH },
    timeoutMs: 5000,
  });
  assert.deepEqual(seen, [["claude-code", MAIN_ID]]);
  assert.equal(result.status, "replied");
  assert.equal(result.mode, "forked");
  assert.equal(existsSync(join(base, "fresh.ran")), false, "no second reply");
  const prompt = readFileSync(join(base, "fork.ran"), "utf8");
  assert.match(prompt, /fork of your main run's session/);
  assert.match(prompt, /phase: running/);
  assert.equal(existsSync(join(project, `${FORK_ID}.jsonl`)), false);
  assert.equal(existsSync(join(project, FORK_ID)), false);
  assert.equal(readFileSync(join(project, `${MAIN_ID}.jsonl`), "utf8"), "main", "the orchestrator's own session is never touched");
  assert.equal(readJsonDir(dirs.done).length, 1);
  assert.equal(readJsonDir(dirs.mainInbox).length, 0);
});

test("a fork that fails before any output is retried fresh; one that failed after output never replies twice", async (t) => {
  const { base, dirs } = runDir(t);
  writeFileSync(join(base, "out.jsonl"), CLAUDE_INIT + "\n");
  const forkOf = (lines, code) => () => fake(base, "fork", lines, code);

  const silent = join(dirs.inbox, "silent.json");
  writeFileSync(silent, JSON.stringify(PERSON_MAIL));
  const retried = await processHumanItem(silent, {
    command: fake(base, "fresh", ['{"type":"result","is_error":false}']),
    forkCommandOf: forkOf(['{"type":"result","is_error":true,"subtype":"error_during_execution"}'], 1),
    dirs, env: { PATH: process.env.PATH }, timeoutMs: 5000, minFreshMs: 500,
  });
  assert.equal(retried.status, "replied");
  assert.equal(retried.mode, "fresh");
  assert.ok(existsSync(join(base, "fresh.ran")));
  assert.doesNotMatch(readFileSync(join(base, "fresh.ran"), "utf8"), /fork of your main run/);
  rmSync(join(base, "fresh.ran"));

  const acted = join(dirs.inbox, "acted.json");
  writeFileSync(acted, JSON.stringify({ ...PERSON_MAIL, thread: "t_fork2" }));
  const stats = { started: 0, replied: 0, failed: 0, fellBack: 0, running: 0 };
  const fellBack = await processHumanItem(acted, {
    command: fake(base, "fresh", ['{"type":"result","is_error":false}']),
    forkCommandOf: forkOf(['{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__context__write"}]}}'], 1),
    dirs, env: { PATH: process.env.PATH }, timeoutMs: 5000, minFreshMs: 500, stats,
  });
  assert.equal(fellBack.status, "fallback");
  assert.equal(fellBack.reason, "fork-exit-1");
  assert.equal(existsSync(join(base, "fresh.ran")), false, "no fresh retry after the fork acted");
  assert.deepEqual(readJsonDir(dirs.mainInbox).map((item) => item.thread), ["t_fork2"], "the main inbox fallback, as for any failed reply");
  assert.equal(stats.forkFailed, 1);
});

test("the fork's time comes out of the reply's budget; a retry with too little left falls back to the main inbox", async (t) => {
  const { base, dirs } = runDir(t);
  writeFileSync(join(base, "out.jsonl"), CLAUDE_INIT + "\n");
  const slow = () => fake(base, "fork", [], 0, 5000);

  const f1 = join(dirs.inbox, "slow.json");
  writeFileSync(f1, JSON.stringify(PERSON_MAIL));
  const started = Date.now();
  const r1 = await processHumanItem(f1, {
    command: fake(base, "fresh", ['{"type":"result","is_error":false}']),
    forkCommandOf: slow, dirs, env: { PATH: process.env.PATH },
    timeoutMs: 3000, forkTimeoutMs: 200, minFreshMs: 500, killGraceMs: 100,
  });
  assert.equal(r1.status, "replied");
  assert.equal(r1.mode, "fresh");
  assert.ok(Date.now() - started < 3000 + 1000);
  rmSync(join(base, "fresh.ran"));

  const f2 = join(dirs.inbox, "late.json");
  writeFileSync(f2, JSON.stringify({ ...PERSON_MAIL, thread: "t_late" }));
  const r2 = await processHumanItem(f2, {
    command: fake(base, "fresh", ['{"type":"result","is_error":false}']),
    forkCommandOf: slow, dirs, env: { PATH: process.env.PATH },
    timeoutMs: 400, forkTimeoutMs: 300, minFreshMs: 500, killGraceMs: 100,
  });
  assert.equal(r2.status, "fallback");
  assert.equal(r2.reason, "fork-timeout");
  assert.equal(existsSync(join(base, "fresh.ran")), false);
  assert.deepEqual(readJsonDir(dirs.mainInbox).map((item) => item.thread), ["t_late"]);
});

test("Codex: the reply forks the orchestrator's thread only with its rollout, and leaves no fork rollout behind", async (t) => {
  const { base, dirs } = runDir(t);
  const codexHome = join(base, "codex");
  writeFileSync(join(base, "out.jsonl"), CODEX_START + "\n");
  const env = { PATH: process.env.PATH, CODEX_HOME: codexHome };
  const ok = ['{"type":"thread.started","thread_id":"' + FORK_ID + '"}', '{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}', '{"type":"turn.completed"}'];

  // No rollout yet: the fresh command.
  const first = join(dirs.inbox, "first.json");
  writeFileSync(first, JSON.stringify(PERSON_MAIL));
  const calls = [];
  const r1 = await processHumanItem(first, { harness: "codex", command: fake(base, "fresh", ok), forkCommandOf: (h, id) => { calls.push(id); return fake(base, "fork", ok); }, dirs, env, timeoutMs: 5000 });
  assert.equal(r1.mode, "fresh");
  assert.deepEqual(calls, []);

  const source = rollout(codexHome, MAIN_ID);
  const sourceText = readFileSync(source, "utf8");
  // A fork that (unexpectedly) wrote a rollout of its own: it is removed after the reply.
  const forkScript = join(base, "fork-writes.cjs");
  writeFileSync(forkScript, `
    const fs = require("fs"), path = require("path");
    const dir = path.join(${JSON.stringify(codexHome)}, "sessions", "2026", "12", "23");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "rollout-2026-12-23T12-00-00-${FORK_ID}.jsonl"), "{}\\n");
    process.stdin.resume(); process.stdin.on("end", () => { for (const l of ${JSON.stringify(ok)}) console.log(l); });
  `);
  const second = join(dirs.inbox, "second.json");
  writeFileSync(second, JSON.stringify({ ...PERSON_MAIL, thread: "t_fork3" }));
  const r2 = await processHumanItem(second, { harness: "codex", command: fake(base, "fresh", ok), forkCommandOf: (h, id) => { calls.push(id); return `node ${forkScript}`; }, dirs, env, timeoutMs: 5000 });
  assert.equal(r2.status, "replied");
  assert.equal(r2.mode, "forked");
  assert.deepEqual(calls, [MAIN_ID]);
  assert.equal(findRollout(codexHome, FORK_ID), null);
  assert.equal(readFileSync(source, "utf8"), sourceText, "the source rollout is left as it was");

  // A failing fork with no output falls back to the fresh command.
  const third = join(dirs.inbox, "third.json");
  writeFileSync(third, JSON.stringify({ ...PERSON_MAIL, thread: "t_fork4" }));
  const r3 = await processHumanItem(third, { harness: "codex", command: fake(base, "fresh", ok), forkCommandOf: () => fake(base, "fork", ['{"type":"turn.failed"}'], 1), dirs, env, timeoutMs: 5000, minFreshMs: 500 });
  assert.equal(r3.status, "replied");
  assert.equal(r3.mode, "fresh");
  assert.equal(cleanupFork("codex", "", MAIN_ID, { env, runDir: base }), 0);
  assert.equal(cleanupFork("codex", CODEX_START, MAIN_ID, { env, runDir: base }), 0, "never the source");
  assert.ok(existsSync(source));
});

test("the live snapshot reports helper counts, running helpers' work, phase, elapsed time and budget state", (t) => {
  const { base } = runDir(t);
  const now = Date.now();
  writeFileSync(join(base, "launched"), "");
  writeFileSync(join(base, "cutoff"), "");
  writeFileSync(join(base, "tasks.json"), JSON.stringify({ startedAt: now - 20 * 60_000, jobs: { "a:1": { status: "claimed" }, "b:1": { status: "claimed" }, "c:1": { status: "verified" } } }));
  writeFileSync(join(base, "helper-stats.json"), JSON.stringify({
    running: 2, started: 3, peak: 2, failed: 0,
    details: [
      { group: 1, model: "claude-sonnet-5-5", claims: ["pr-review:4"], status: "running" },
      { group: 2, model: "claude-haiku-5-5", claims: ["mail\u0007-t9:2", "sheet:7"], status: "running" },
      { group: 3, model: "claude-haiku-5-5", claims: ["old:1"], status: "ok" },
    ],
  }));
  const live = readLiveState(base, { env: { RUN_URGENT_EXTRA: "1", PERSON_FIRST: "1" }, now });
  assert.equal(live.phase, "running");
  assert.equal(live.claimed, 2);
  assert.equal(live.cutoff, true);
  assert.equal(live.wrapUp, false);
  assert.equal(live.urgentExtra, true);
  const text = snapshotText(live);
  assert.match(text, /phase: running/);
  assert.match(text, /elapsed: 20 min/);
  assert.match(text, /helpers: 2 running, 3 started, peak 2, 0 failed/);
  assert.match(text, /helper group 1 \(claude-sonnet-5-5\) running: pr-review:4/);
  assert.match(text, /helper group 2 \(claude-haiku-5-5\) running: mail -t9:2, sheet:7/);
  assert.doesNotMatch(text, /old:1/, "only running helpers are listed");
  assert.match(text, /claimed work items: 2/);
  assert.match(text, /past the person-first cutoff/);
  assert.match(text, /daily spend limit/);
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f]/);

  const prompt = humanReplyPrompt(PERSON_MAIL, { bot: "torvalds", botName: "Torvalds", snapshot: text });
  assert.ok(prompt.includes(text));
  assert.match(prompt, /real numbers/);
  assert.match(prompt, /Never say no helpers are running when it lists running helpers/);
  assert.match(prompt, /STEER: /);
  assert.doesNotMatch(prompt, /fork of your main run/);
  assert.match(humanReplyPrompt(PERSON_MAIL, { snapshot: text, forked: true }), /fork of your main run's session[^\n]*do not dispatch/);

  // Model exited, wrap-up, a run with no helpers yet, and a flood bounded.
  writeFileSync(join(base, "model-exit"), "0");
  writeFileSync(join(base, "tasks.json"), JSON.stringify({ startedAt: now - (RUN_WRAP_UP_MS + 60_000), jobs: {} }));
  rmSync(join(base, "helper-stats.json"));
  const late = snapshotText(readLiveState(base, { env: { UNIFIED_INBOX: "1" }, now }));
  assert.match(late, /orchestrator finished its turn/);
  assert.match(late, /helpers: none started yet/);
  assert.match(late, /wrapping up/);
  const flood = snapshotText({ phase: "running", helpers: { running: 99, started: 99, runningDetails: Array.from({ length: 99 }, (_, group) => ({ group, model: "m".repeat(500), claims: ["x".repeat(500), "y".repeat(500), "z".repeat(500), "w"] })) } });
  assert.ok(flood.length <= SNAPSHOT_MAX);
  assert.equal(snapshotText(readLiveState(join(base, "missing"), { env: { UNIFIED_INBOX: "1" } })), "phase: starting\nhelpers: none started yet");
  // Without the unified inbox no pool counts helpers: the snapshot never claims none are running.
  const plain = snapshotText(readLiveState(join(base, "missing"), { env: { UNIFIED_INBOX: "0" } }));
  assert.match(plain, /helpers: not counted in this run/);
  assert.doesNotMatch(plain, /none started/);
  assert.equal(RUN_WRAP_UP_MS, WRAP_UP_MS);
});

test("a reply's STEER line is parsed from its final message and handed to the main inbox as already answered", async (t) => {
  assert.equal(finalTextOf({ harness: "claude-code", stdout: '{"type":"assistant"}\n{"type":"result","result":"Sure.\\nSTEER: pause the deploy work"}' }), "Sure.\nSTEER: pause the deploy work");
  assert.equal(finalTextOf({ harness: "codex", stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"one"}}\n{"type":"item.completed","item":{"type":"mcp_tool_call"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"two\\nSTEER: stop"}}' }), "two\nSTEER: stop");
  assert.equal(steerOf("Done.\nSTEER: pause the deploy work"), "pause the deploy work");
  assert.equal(steerOf("Done.\n**STEER:** do the billing bug first  "), "do the billing bug first");
  assert.equal(steerOf("Done. No steer here."), null);
  assert.equal(steerOf("STEER:   "), null);
  assert.equal(steerOf("STEER: " + "a\u0000".repeat(400)).length, 300);
  assert.equal(actedOf({ harness: "claude-code", stdout: '{"type":"system","subtype":"init"}\n{"type":"result"}' }), false);
  assert.equal(actedOf({ harness: "claude-code", stdout: '{"type":"assistant"}' }), true);
  assert.equal(actedOf({ harness: "codex", stdout: '{"type":"thread.started"}\n{"type":"turn.failed"}' }), false);
  assert.equal(actedOf({ harness: "codex", stdout: '{"type":"item.started","item":{"type":"mcp_tool_call"}}' }), true);

  const steer = steerItemOf(PERSON_MAIL, "pause the deploy work", Date.UTC(2026, 11, 23));
  assert.equal(steer.type, "steer");
  assert.equal(steer.steerOnly, true);
  assert.equal(steer.alreadyRepliedToHuman, true);
  assert.equal(steer.from, "@nora");
  assert.equal(steer.thread, "t_fork1");
  assert.equal(steer.notice, STEER_NOTICE);
  assert.equal(steer.human, undefined);
  assert.equal(fromPerson(steer), false, "a steer never asks for another reply");

  const { base, dirs } = runDir(t);
  const file = join(dirs.inbox, "a.json");
  writeFileSync(file, JSON.stringify(PERSON_MAIL));
  const stats = { started: 0, replied: 0, failed: 0, fellBack: 0, running: 0 };
  const result = await processHumanItem(file, {
    command: fake(base, "fresh", [JSON.stringify({ type: "result", is_error: false, result: "On it, pausing.\nSTEER: pause the deploy work" })]),
    dirs, env: { PATH: process.env.PATH }, timeoutMs: 5000, stats,
  });
  assert.equal(result.status, "replied");
  assert.equal(result.steer, "pause the deploy work");
  assert.equal(stats.steered, 1);
  const [handed] = readJsonDir(dirs.mainInbox);
  assert.equal(handed.type, "steer");
  assert.equal(handed.alreadyRepliedToHuman, true);
  assert.equal(handed.directive, "pause the deploy work");
  assert.ok(readdirSync(dirs.mainInbox).every((name) => name.endsWith("-steer.json")));

  // No STEER line, no steer item.
  const quiet = join(dirs.inbox, "b.json");
  writeFileSync(quiet, JSON.stringify({ ...PERSON_MAIL, thread: "t_quiet" }));
  await processHumanItem(quiet, { command: fake(base, "fresh", ['{"type":"result","is_error":false,"result":"Answered."}']), dirs, env: { PATH: process.env.PATH }, timeoutMs: 5000 });
  assert.equal(readJsonDir(dirs.mainInbox).length, 1);
});

test("work: a steer reaches the orchestrator once, in the next answer, never as a person waiting on a reply", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "steer-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "inbox"));
  mkdirSync(join(dir, "taken"));
  const prior = process.env.PERSON_FIRST;
  process.env.PERSON_FIRST = "1";
  t.after(() => { if (prior === undefined) delete process.env.PERSON_FIRST; else process.env.PERSON_FIRST = prior; });
  const page = { snapshot: "s1", total: 1, tasks: [{ id: "a", version: "1", kind: "doc", note: "a.md", disposition: "actionable" }] };
  const call = async () => page;
  assert.equal(await work(dir, call, ["start"]), "pending");

  const steer = steerItemOf(PERSON_MAIL, "do the billing bug first");
  writeFileSync(join(dir, "inbox", "1-steer.json"), JSON.stringify(steer));
  assert.equal(waitingOf(dir, null), null, "a steer is not a person's message waiting on a reply");

  // `work wait` returns at once and shows it.
  const waited = String(await work(dir, call, ["wait"]));
  assert.ok(waited.startsWith("refresh"));
  const notice = JSON.parse(waited.split("\n")[1]);
  assert.deepEqual(notice.steer, [{ directive: "do the billing bug first", from: "@nora", thread: "t_fork1", at: steer.at }]);
  assert.equal(notice.steerNote, STEER_NOTICE);
  assert.equal(notice.personWaiting, undefined);
  assert.equal(notice.answerFirst, undefined);
  assert.equal(readJsonDir(join(dir, "inbox")).length, 0);
  assert.equal(readJsonDir(join(dir, "steers-seen")).length, 1);
  // Shown once.
  const again = await work(dir, call, ["overview"]);
  assert.ok(again.every((row) => row.steer === undefined));

  // A refresh takes a steer from the inbox and shows it in its own answer.
  writeFileSync(join(dir, "inbox", "2-steer.json"), JSON.stringify(steerItemOf(PERSON_MAIL, "stop the sweep")));
  const refreshed = await work(dir, call, ["refresh"]);
  assert.equal(refreshed.at(-1).steer[0].directive, "stop the sweep");
  assert.equal(refreshed.at(-1).answerFirst, undefined);
  assert.equal(readJsonDir(join(dir, "taken")).filter((item) => item.type === "steer").length, 0);

  // One the run never saw is left for the next run, once.
  writeFileSync(join(dir, "inbox", "3-steer.json"), JSON.stringify(steerItemOf(PERSON_MAIL, "hold merges")));
  await work(dir, call, ["end"]);
  assert.deepEqual(readJsonDir(join(dir, "steers")).map((item) => item.directive), ["hold merges"]);
  const leftover = itemsOf(execFileSync("bash", ["-c", leftoverCommand()[2].replaceAll("/tmp/botrun", dir)], { encoding: "utf8" }));
  assert.deepEqual(leftover.filter((item) => item.type === "steer").map((item) => [item.directive, item.alreadyRepliedToHuman]), [["hold merges", true]]);
  assert.ok(leftover.every((item) => !fromPerson(item) || item.type !== "steer"));

  // The next run reads it at its start: carried, shown, and not carried again.
  const next = mkdtempSync(join(tmpdir(), "steer-next-"));
  t.after(() => rmSync(next, { recursive: true, force: true }));
  mkdirSync(join(next, "inbox"));
  mkdirSync(join(next, "taken"));
  writeFileSync(join(next, "inbox", "0-1.json"), JSON.stringify(leftover.find((item) => item.type === "steer")));
  await work(next, call, ["start"]);
  assert.equal(readJsonDir(join(next, "steers"))[0].carried, true);
  const nextLeftover = itemsOf(execFileSync("bash", ["-c", leftoverCommand()[2].replaceAll("/tmp/botrun", next)], { encoding: "utf8" }));
  assert.equal(nextLeftover.filter((item) => item.type === "steer").length, 0, "carried forward at most once");
  const shown = await work(next, call, ["helpers"]);
  assert.equal(shown.at(-1).steer[0].fromLastRun, true);
  assert.equal(takeSteers(next), null);
  // At most five an answer; the rest wait for the next answer, none lost.
  for (let i = 0; i < 7; i++) writeFileSync(join(next, "inbox", `s${i}.json`), JSON.stringify(steerItemOf(PERSON_MAIL, `step ${i}`)));
  assert.deepEqual(takeSteers(next).steer.map((x) => x.directive), ["step 0", "step 1", "step 2", "step 3", "step 4"]);
  assert.deepEqual(takeSteers(next).steer.map((x) => x.directive), ["step 5", "step 6"]);
  assert.equal(workModule.STEER_NOTICE, STEER_NOTICE);
});

test("next-asks prints a steer marked already answered, and both prompts say to act on it without replying", (t) => {
  const base = mkdtempSync(join(tmpdir(), "steer-asks-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const script = runCommand("claude-code")[2];
  const nextAsks = script.slice(script.indexOf("<<'NEXT_ASKS'\n") + 14, script.indexOf("\nNEXT_ASKS\n")).replaceAll("/tmp/botrun", base);
  writeFileSync(join(base, "next-asks"), nextAsks);
  mkdirSync(join(base, "inbox"), { recursive: true });
  writeFileSync(join(base, "inbox", "1-steer.json"), JSON.stringify(steerItemOf(PERSON_MAIL, "pause the deploy work")));
  const [line] = itemsOf(execFileSync("bash", [join(base, "next-asks"), "1"], { encoding: "utf8" }));
  assert.equal(line.type, "steer");
  assert.equal(line.alreadyRepliedToHuman, true);
  assert.equal(line.steerOnly, true);
  assert.match(line.notice, /do NOT reply to the person again/);

  const unified = promptOf({ botName: "Torvalds", bot: "torvalds", cardPath: "bots/nora/torvalds/about.md", unified: true });
  assert.match(unified, /work answer with steer[^\n]*do NOT reply to the person again/);
  const plain = promptOf({ botName: "Torvalds", bot: "torvalds", cardPath: "bots/nora/torvalds/about.md", unified: false });
  assert.match(plain, /type steer and alreadyRepliedToHuman true[^\n]*do NOT reply to the person again/);

  const env = orchestrationEnv(harnessOf("claude-code"), { bot: "torvalds", botName: "Torvalds" }, { helperLimit: 6, urgentExtra: true }, true);
  assert.equal(env.RUN_URGENT_EXTRA, "1");
  assert.equal(orchestrationEnv(harnessOf("claude-code"), { bot: "torvalds" }, { helperLimit: 6 }, true).RUN_URGENT_EXTRA, "0");
});

test("session forking is one per-harness adapter: the reply table and every harness adapter agree, and Antigravity returns null", () => {
  const { REPLY_HARNESSES, replyHarnessOf } = plan;
  for (const name of ["claude-code", "codex", "antigravity"]) {
    const adapter = harnessOf(name);
    assert.equal(typeof adapter.fork?.command, "function", `${name} adapter exposes fork.command`);
    assert.equal(adapter.fork.command(MAIN_ID), forkReplyCommandOf(name, MAIN_ID), `${name} adapter matches the reply table`);
    assert.equal(adapter.fork.supported, typeof REPLY_HARNESSES[name].forkCommand === "function", name);
    for (const key of ["command", "forkCommand", "sessionId", "needsRollout", "finalText", "acted", "forkCleanup"]) {
      assert.ok(key in REPLY_HARNESSES[name], `${name} reply adapter has ${key}`);
    }
  }
  assert.equal(harnessOf("antigravity").fork.supported, false);
  assert.equal(harnessOf("antigravity").fork.command(MAIN_ID), null);
  assert.equal(replyHarnessOf("unknown-harness").forkCommand, null);
  assert.equal(replyHarnessOf("antigravity").command, null);
  assert.equal(replyHarnessOf("codex").needsRollout, true);
  assert.equal(replyHarnessOf("claude-code").needsRollout, false);
});

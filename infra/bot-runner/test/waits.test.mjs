// What a thread waits on instead of asking GitHub in a loop (SUPA-473): the list, the runner's one look at each thing,
// and a real coordinator run in which the thread ends, holds no slot, wakes nobody, and is reopened once.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { orchestrationEnv, runCommand, runEnvOf } from "../src/scripts.js";
import { harnesses } from "../src/harnesses.js";
import { openOf, unreached, wakeText } from "../src/coordinatorWake.mjs";
import { parseOvers, parseRead, signalsFrom } from "../src/signals.js";
import { applySteps, readSteps, stepsPrompt, waitFrom } from "../src/threadSteps.mjs";
import { lookAt, waitOf } from "../src/waits.mjs";
import { settledGroups } from "../src/threadWaits.mjs";
import { box, linux, mail, scratch, until } from "./coordinatorBox.mjs";

const HEAD = "a".repeat(40), MERGE = "b".repeat(40), LIVE = "c".repeat(40);
const RUN = "https://github.com/acme/app/actions/runs/77";
const check = (name, conclusion, extra = {}) => ({ name, status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, startedAt: "2026-12-28T02:00:00Z", checkSuite: { workflowRun: { workflow: { name: "ci" } } }, ...extra });
const open = (nodes, extra = {}) => ({ state: "OPEN", headRefOid: HEAD, commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: nodes && { contexts: { pageInfo: { hasNextPage: false }, nodes } } } }] }, ...extra });
const merged = { state: "MERGED", mergedAt: "2026-12-28T02:22:17Z", mergeCommit: { oid: MERGE } };

/** A stand-in GitHub: `pulls` by "owner/repo#n", REST answers by the start of their path. Keeps what it was asked. */
function github(pulls = {}, rest = {}) {
  const calls = [];
  const request = async (url, { body }) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(path);
    const json = (said) => ({ ok: true, json: async () => said });
    if (path === "/graphql") {
      const asked = [...JSON.parse(body).query.matchAll(/(p\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)];
      return json({ data: Object.fromEntries(asked.map(([, key, owner, name, n]) => [key, { pullRequest: pulls[`${owner}/${name}#${n}`] ?? null }])) });
    }
    const found = Object.entries(rest).find(([start]) => path.startsWith(start));
    if (found && found[1] === "fail") return { ok: false, status: 500 };
    return found ? json(found[1]) : { ok: false, status: 404 };
  };
  return { calls, look: async (...waits) => Object.fromEntries(await lookAt(waits.map(([kind, which]) => waitOf(kind, which)), request)) };
}

test("only a thing on the list can be waited on, in one spelling", () => {
  assert.deepEqual(waitOf("checks", "https://github.com/acme/app/pull/12"), { kind: "checks", which: "acme/app#12" });
  assert.deepEqual(waitOf("live", " acme/app#12 "), { kind: "live", which: "acme/app#12" });
  assert.deepEqual(waitOf("run", RUN + "/job/9"), { kind: "run", which: RUN });
  for (const [kind, which] of [["checks", "acme/app"], ["checks", "../..#1"], ["run", "https://evil.test/acme/app/actions/runs/1"], ["run", "77"], ["constructor", "acme/app#1"], ["helper", "t-3"], ["checks", null], [undefined, undefined]])
    assert.equal(waitOf(kind, which), null, `${kind} ${which}`);
});

test("checks: over when all are done or one fails, by the newest run of each, and never on what isn't known", async () => {
  const cases = {
    1: [open([check("a", "SUCCESS"), check("b", "SKIPPED"), { context: "deploy", state: "SUCCESS" }]), "passed"],
    2: [open([check("a", "FAILURE"), check("b", null)]), "failed"],
    3: [open([check("a", "SUCCESS"), check("b", null)]), undefined],
    4: [open([check("a", "FAILURE"), check("a", "SUCCESS", { startedAt: "2026-12-28T02:09:00Z" })]), "passed"],
    5: [open([check("a", "CANCELLED"), check("b", null)]), undefined],
    6: [open([check("a", "FAILURE"), check("a", "SUCCESS", { checkSuite: { workflowRun: { workflow: { name: "other" } } } })]), "failed"],
    7: [open([]), undefined],
    8: [open(null), undefined],
    9: [open([check("a", "SUCCESS")], { headRefOid: LIVE }), undefined],
    10: [merged, "passed"],
    11: [{ state: "CLOSED" }, "failed"],
    12: [open([{ context: "deploy", state: "EXPECTED" }]), undefined],
    13: [null, undefined],
  };
  const { calls, look } = github(Object.fromEntries(Object.entries(cases).map(([n, [pull]]) => ["acme/app#" + n, pull])));
  const said = await look(...Object.keys(cases).map((n) => ["checks", "acme/app#" + n]));
  for (const [n, [, how]] of Object.entries(cases)) assert.equal(said["checks acme/app#" + n], how, "pull request " + n);
  assert.deepEqual(calls, ["/graphql"], "all in one question");
});

const WORKFLOWS = { workflows: [
  { id: 101, name: "Deploy to Production", path: ".github/workflows/deploy-production.yml" },
  { id: 102, name: "Full checks", path: ".github/workflows/full-checks.yml" },
] };

test("live: a finished production deploy that has the merge, or the deploy or main's full checks that have it failing", async () => {
  const run = (status, conclusion, at = "2026-12-28T02:30:00Z", sha = LIVE, id = 55) => ({ id, status, conclusion, created_at: at, head_sha: sha, workflowName: "Deploy to Production" });
  const said = async ({ work = WORKFLOWS.workflows, deploys = [], full = [], compare = "ahead", pull = merged, jobs = [], extra = {} }) => (await github({ "acme/app#1": pull }, {
    "/repos/acme/app/actions/workflows?": { workflows: work },
    "/repos/acme/app/actions/workflows/101/runs": { workflow_runs: deploys },
    "/repos/acme/app/actions/workflows/102/runs": { workflow_runs: full },
    "/repos/acme/app/actions/runs/55/jobs": { jobs },
    "/repos/acme/app/compare/": { status: compare },
    ...extra,
  }).look(["live", "acme/app#1"]))["live acme/app#1"];
  assert.equal(await said({ deploys: [run("completed", "success")] }), "passed");
  assert.equal(await said({ deploys: [run("in_progress", null)] }), undefined);
  assert.equal(await said({ deploys: [run("completed", "failure")] }), "failed");
  assert.equal(await said({ deploys: [run("in_progress", null, "2026-12-28T02:40:00Z"), run("completed", "failure")] }), undefined, "a newer deploy is still going");
  assert.equal(await said({ deploys: [run("in_progress", null, "2026-12-28T02:40:00Z", LIVE, 60), run("completed", "failure", "2026-12-28T02:35:00Z", LIVE, 59), run("completed", "failure", "2026-12-28T02:34:00Z", LIVE, 58), run("completed", "failure", "2026-12-28T02:33:00Z", LIVE, 57)] }), undefined, "four runs: the newest still going is not dropped for the oldest failures");
  assert.equal(await said({ deploys: [run("completed", "success")], compare: "diverged" }), undefined, "a deploy without the merge");
  assert.equal(await said({ deploys: [run("completed", "success", "2026-12-28T01:00:00Z")] }), undefined, "a deploy from before the merge");
  const oldDeploy = run("completed", "success", "2026-12-28T01:00:00Z");
  assert.equal(await said({ deploys: [oldDeploy], full: [run("completed", "failure", "2026-12-28T02:40:00Z")] }), "failed");
  assert.equal(await said({ deploys: [oldDeploy], full: [run("completed", "success")] }), undefined, "the deploy has not started yet");
  const newerRed = run("completed", "failure", "2026-12-28T02:40:00Z");
  assert.equal(await said({ deploys: [oldDeploy], full: [newerRed, run("in_progress", null)] }), undefined, "an older full run with the merge is still going");
  assert.equal(await said({ deploys: [oldDeploy], full: [newerRed, run("completed", "success")] }), undefined, "an older one passed, so its deploy is coming");
  assert.equal(await said({ deploys: [oldDeploy], full: [newerRed, run("completed", "failure")] }), "failed", "every one failed");
  assert.equal(await said({ work: [], full: [run("completed", "failure")] }), undefined, "a repository with no production deploy workflow stays not known");
  // A separate OTA upload workflow is not itself the backend deploy: its success must not say the merge is live.
  assert.equal(await said({ work: [...WORKFLOWS.workflows, { id: 103, name: "Publish production OTA", path: ".github/workflows/deploy-production-ota.yml" }], deploys: [], extra: { "/repos/acme/app/actions/workflows/103/runs": { workflow_runs: [run("completed", "success")] } } }), undefined, "an OTA success is not the deploy");
  // A renamed production deploy workflow is found by the same name rule the GitHub connector uses.
  assert.equal(await said({ work: [{ id: 101, name: "Release to Production", path: ".github/workflows/release.yml" }], deploys: [run("completed", "success")] }), "passed");
  // A failed run that failed only at its deploy gate was refused, not a broken deploy.
  assert.equal(await said({ deploys: [run("completed", "failure")], jobs: [{ name: "Require the full checks to be green on main", conclusion: "failure" }] }), undefined, "refused at the gate is not a failed deploy");
  assert.equal(await said({ deploys: [run("completed", "failure")], jobs: [{ name: "Require the full checks to be green on main", conclusion: "failure" }, { name: "Deploy", conclusion: "failure" }] }), "failed");
  // An unreadable jobs list or runs list is not a failed deploy: it stays unknown.
  assert.equal(await said({ deploys: [run("completed", "failure")], jobs: "fail" }), undefined, "jobs unread stays unknown");
  assert.equal(await said({ extra: { "/repos/acme/app/actions/workflows/101/runs": "fail" }, full: [run("completed", "failure", "2026-12-28T02:40:00Z")] }), undefined, "deploy runs unread stays unknown even when full checks are red");
  assert.equal(await said({ work: "fail", full: [run("completed", "failure", "2026-12-28T02:40:00Z")] }), undefined, "workflow list unread stays unknown");
  assert.equal(await said({ pull: open([check("a", "FAILURE")]) }), "failed", "it can't merge");
  assert.equal(await said({ pull: open([check("a", "SUCCESS")]) }), undefined, "not merged yet");
});

test("run, and one look for one thing however many threads wait on it", async () => {
  const at = (status, conclusion) => github({}, { "/repos/acme/app/actions/runs/77": { status, conclusion } });
  assert.deepEqual(await at("completed", "success").look(["run", RUN]), { ["run " + RUN]: "passed" });
  assert.deepEqual(await at("completed", "cancelled").look(["run", RUN]), { ["run " + RUN]: "failed" });
  assert.deepEqual(await at("queued", null).look(["run", RUN]), {});
  assert.deepEqual(await github().look(["run", RUN]), {}, "one GitHub can't show is still waited on");
  const { calls, look } = github({ "acme/app#1": merged }, { "/repos/acme/app/actions/runs/77": { status: "completed", conclusion: "success" }, "/repos/acme/app/actions/workflows?": { workflows: [] } });
  await look(["run", RUN], ["run", RUN], ["checks", "acme/app#1"], ["live", "acme/app#1"], ["live", "acme/app#1"]);
  assert.deepEqual(calls.map((path) => path.split("?")[0]).sort(), ["/graphql", "/repos/acme/app/actions/runs/77", "/repos/acme/app/actions/workflows"]);
});

test("the signal: once for each thread, from an ended thread's own wait, and its pull request is not asked about twice", () => {
  const now = Date.parse("2026-12-28T02:30:00Z");
  const waits = { kind: "checks", which: "acme/app#12" };
  const { threads } = parseRead(JSON.stringify({ threads: [
    { id: "t-1", state: "review", endedAt: 5, pr: "acme/app#12", waits }, { id: "t-2", state: "done", endedAt: 5, waits },
    { id: "t-3", state: "done", endedAt: 5, waits, over: true }, { id: "t-4", state: "done", endedAt: 5, waits: { kind: "checks", which: "$(id)" } },
  ] }));
  assert.deepEqual(threads.map(({ pull, wait }) => [pull, wait ?? null]), [[null, waits], [null, waits], [null, null], [null, null]]);
  const seen = { threads: Object.fromEntries(threads.map(({ id, state }) => [id, { s: state, e: 1 }])) };
  assert.deepEqual(signalsFrom({ threads, seen, now }).signals, []);
  const overs = parseOvers(JSON.stringify({ over: [["checks acme/app#12", "failed"], ["checks acme/app#13", "rm -rf"]] }));
  assert.deepEqual([...overs], [["checks acme/app#12", "failed"]]);
  const told = signalsFrom({ threads, seen, overs, now });
  assert.deepEqual(told.signals.map(({ thread, signal }) => [thread, signal]), [["t-1", "wait_failed"], ["t-2", "wait_failed"]]);
  assert.deepEqual(signalsFrom({ threads, seen: told.seen, overs, now }).signals, []);
});

test("settling a missing wait never touches one recorded after the snapshot was read", () => {
  const held = new Map([["1", 100], ["2", 200], ["3", 300]]);
  // Snapshot read at 250: group 1 was already waiting and is gone (settle); group 2 ended at 200 before the read but
  // is still in the snapshot; group 3 was recorded at 300, after the snapshot, so its live wait must be left alone.
  assert.deepEqual(settledGroups(held, [{ id: "t-2" }], 250), ["1"]);
});

test("a thread ending to wait says so through its wait, never as a finished thread that wakes a model turn", () => {
  const now = Date.parse("2026-12-28T02:30:00Z");
  const wait = { kind: "checks", which: "acme/app#12" };
  const said = signalsFrom({
    threads: [{ id: "t-1", state: "review", ended: true, wait, pull: null, progressAt: 0 }],
    seen: { threads: { "t-1": { s: "working" } } },
    now,
  });
  assert.deepEqual(said.signals.map(({ signal }) => signal), [], "its end is the wait, not finished");
  assert.equal(said.seen.threads["t-1"].e, 1);
});

test("thread-steps wait: refused for what isn't on the list or is over already, and kept with the checklist", async (t) => {
  await assert.rejects(waitFrom(["helper", "t-3"]), /checks OWNER\/REPO#12.*live.*run https/);
  await assert.rejects(waitFrom(["checks", "acme/app#1"], async () => new Map([["checks acme/app#1", "failed"]])), /already failed. Go on from there/);
  assert.deepEqual(await waitFrom(["checks", "acme/app#1"], async () => { throw Error("no network"); }), { kind: "checks", which: "acme/app#1" });
  const wait = { kind: "checks", which: "acme/app#1" };
  const report = { steps: [{ text: "Fix", state: "doing" }], state: "working", wait };
  assert.deepEqual(applySteps(report, ["done", "1"]).wait, wait);
  assert.equal(applySteps(report, ["working"]).wait, undefined, "it goes on instead");
  const dir = scratch(t, "waits-");
  mkdirSync(join(dir, "thread-steps"));
  writeFileSync(join(dir, "thread-steps", "3.json"), JSON.stringify({ ...report, wait: { kind: "checks", which: "no" } }));
  assert.equal(readSteps(dir, 3).wait, undefined);
  const command = (env) => execFileSync(process.execPath, [fileURLToPath(new URL("../src/threadSteps.mjs", import.meta.url)), "3", "wait", "checks", "acme/app#1"], { env: { PATH: process.env.PATH, HELPER_RUN_DIR: dir, ...env }, stdio: "pipe" });
  assert.throws(() => command({}), /Use: thread-steps/, "only a coordinator's thread may");
});

test("the switch: a coordinator's threads alone, off with THREAD_WAITS or the signals", () => {
  const given = (worker, coordinator = true) => runEnvOf({}, orchestrationEnv(harnesses["claude-code"], { bot: "example" }, { coordinator }, true), worker);
  const says = (env) => /thread-steps 3 wait with/.test(stepsPrompt(3, env));
  assert.equal(says(given({})), true);
  for (const env of [given({ THREAD_WAITS: "0" }), given({ COORDINATOR_SIGNALS: "off" }), given({}, false), {}]) assert.equal(says(env), false);
});

test("a thread that waits is not to be settled, and one whose wait is over is", () => {
  const thread = { id: "t-1", name: "Fix", state: "review", ended: true, keys: ["a:1"], report: "Pushed." };
  const snapshot = (more) => ({ people: [], work: [], free: 3, threads: [{ ...thread, ...more }] });
  const waiting = snapshot({ waits: "the checks on acme/app#1" });
  assert.deepEqual(openOf(waiting), []);
  assert.match(wakeText({ snapshot: waiting }), /ended to wait for the checks on acme\/app#1, and holds no slot. Leave it/);
  assert.doesNotMatch(wakeText({ snapshot: waiting }), /settle it now|Pushed/);
  assert.equal(unreached({ turns: 1, calls: 0, failed: false, limited: false, snapshot: waiting }), false);
  const over = snapshot({ waited: { on: "the checks on acme/app#1", over: "failed" } });
  assert.deepEqual(openOf(over), ["t-1"]);
  assert.match(wakeText({ snapshot: over, events: [{ type: "signal", signal: "wait_failed", thread: "t-1" }] }), /Thread t-1 waited for something that has now failed.*settle it now.*which failed. If its work isn't finished, resume_thread it/s);
});

const START = `
  const first = !fs.existsSync(base + "/first");
  fs.writeFileSync(base + "/first", "");
  if (first) await tool("start_thread", { name: "Fix", description: "Fix it.", brief: "Fix it.", size: "small", keys: ["a:1"] });
  else if (input.includes("which passed")) await tool("resume_thread", { thread: "t-1", message: "The checks passed: finish it." });
  else if (input.includes("which is still not over") || input.includes("Ended: settle it now")) { await context({ answer: "a" }); for (const id of ["t-1", "t-2"]) if (input.includes(id + " ")) await tool("finish_thread", { thread: id, evidence: "done" }); }`;
const waiting = (dir, group = 1) => {
  mkdirSync(join(dir, "thread-steps"), { recursive: true });
  writeFileSync(join(dir, "thread-steps", group + ".json"), JSON.stringify({ steps: [{ text: "Wait for checks", state: "doing" }], state: "working", wait: { kind: "checks", which: "acme/app#1" } }));
};
const signal = (dir, kind, thread = "t-1") => writeFileSync(join(dir, "inbox", `${Date.now()}-s.json`), JSON.stringify({ type: "signal", signal: kind, thread, at: new Date().toISOString(), unified: "1" }));
const snapshotOf = (b) => JSON.parse(execFileSync(join(b.dir, "work"), ["snapshot"], { env: { PATH: process.env.PATH, HOME: b.home, COORDINATOR: "1" } }));
const waitingRead = (b) => until(() => { try { return JSON.parse(readFileSync(join(b.dir, "threads.json"), "utf8")).threads[0]?.steps?.length > 0; } catch { return false; } }, "the pool reads the checklist");

test("a real run: the waiting thread wakes nobody and keeps the run going, then is reopened once in its own conversation", linux, async (t) => {
  const b = await box(t, [mail("a", "bot-x")], START);
  b.shell(runCommand(), { KEEP_BUSY: "0", THREAD_WAITS: "1" });
  await until(() => existsSync(join(b.base, "thread-input")), "the thread");
  waiting(b.dir);
  await waitingRead(b);
  const before = b.wakes().length;
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "helper-1.json")), "the thread's end");
  await until(() => { const s = snapshotOf(b); return s.threads[0]?.waits === "the checks on acme/app#1" && s.running === 0; }, "the thread holds no slot");
  assert.equal(b.wakes().length, before, "its end wakes nobody");
  assert.equal(existsSync(join(b.dir, "exit")), false, "and the run goes on");
  signal(b.dir, "wait_passed");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  const threads = b.log("threads").map((line) => JSON.parse(line));
  assert.equal(threads.length, 2, "only the start and the one wait_passed turn ran");
  assert.deepEqual([threads[1].session, threads[1].resumed], [threads[0].session, true]);
  assert.equal(b.wakes().filter(({ input }) => input.includes("has now passed")).length, 1);
});

test("a real run: a wait that is never over is handed back, and a signal for one already settled wakes nobody", linux, async (t) => {
  const b = await box(t, [mail("a", "bot-x")], START);
  const loop = join(b.lib, "coordinator.mjs");
  writeFileSync(loop, readFileSync(loop, "utf8").replace("wait: MAX_WAIT_MS", "wait: 700"));
  b.shell(runCommand(), { KEEP_BUSY: "0", THREAD_WAITS: "1" });
  await until(() => existsSync(join(b.base, "thread-input")), "the thread");
  waiting(b.dir);
  await waitingRead(b);
  writeFileSync(join(b.base, "thread-done"), "");
  await until(() => existsSync(join(b.dir, "helper-1.json")), "the thread's end");
  signal(b.dir, "wait_passed", "t-9");
  await until(() => existsSync(join(b.dir, "exit")), "the run's end");
  const wakes = b.wakes().map(({ input }) => input);
  assert.equal(wakes.filter((input) => input.includes("which is still not over after an hour")).length, 1);
  assert.equal(wakes.some((input) => input.includes("Thread t-9")), false);
  assert.equal(b.log("threads").length, 1);
});

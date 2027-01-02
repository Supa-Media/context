/**
 * The helpers Tex starts in a bot's own box (`src/texHelpers.js`, SUPA-367), over the real object with a stand-in box:
 * never twice, "ended" only once nothing of it runs, every end of the box naming its grants, and the bot's own object
 * left alone but for its ledger. `texPool.test.mjs` has the box's side with real processes. Fake values only.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted), each failing the tests named for it: sending an end that
 * names no grant; dropping a refresh's or an opening box's grant; saying "ended" when a process is left; starting a part
 * again; letting a start through after its cancel; adding a box's whole cost each time; handing a message over twice;
 * forgetting an end that was not confirmed; keeping one person's box for the next.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { ASKING, SECRET, SESSION, WHO, world } from "./texHelperWorld.mjs";
import { END_RETRY_MS, IDLE_MS, REPORT_MS, KEEP_MS, MAX_PART_MS, OPEN_RETRY_MS, STUCK_MS } from "../src/texHelpers.js";
import { askOf } from "../src/asks.js";
import { REFRESH_MS } from "../src/refresh.js";
const NOW = 1_800_000_000_000;
const done = (report = "Done.") => ({ assigned: true, state: "done", steps: [], session: SESSION, result: { status: "done", report } });

beforeEach((t) => {
  t.mock.method(console, "log", () => undefined);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
});

test("a helper starts, says how it is, and ends with its answer once nothing of it runs", async () => {
  const w = world();
  const { ok, runId, deadline } = await w.ask({ brief: "Fix the page.", size: "small", resumeSession: SESSION });
  assert.deepEqual([ok, /^bx_[0-9a-f]{32}$/.test(runId), deadline], [true, true, NOW + MAX_PART_MS]);
  assert.equal((await w.status(runId)).state, "starting");
  await w.tick();
  assert.deepEqual(w.box.assigned, [{ group: "1", name: "Fix the page", brief: "Fix the page.", size: "small", session: SESSION, deadline: NOW + MAX_PART_MS }]);
  w.box.said[1] = { assigned: true, state: "running", lastProgressAt: NOW, steps: [{ text: "Read it", state: "done" }, { text: "x", state: "odd" }], pr: "acme/app#12", session: SESSION };
  await w.tick();
  const { state, run } = await w.status(runId);
  assert.deepEqual([state, run.checklist, run.pr, run.lastProgressAt, run.result], ["running", [{ text: "Read it", state: "done" }], "acme/app#12", NOW, undefined]);
  w.box.said[1] = { ...done(), pr: "acme/app#12" };
  w.box.unkillable.add("1");
  await w.tick();
  assert.equal((await w.status(runId)).state, "running", "a process of it is left");
  w.box.unkillable.clear();
  await w.tick();
  const after = await w.status(runId);
  assert.deepEqual([after.state, after.run.result, after.run.pr], ["ended", { outcome: "finished", answer: "Done.", session: SESSION }, "acme/app#12"]);
  assert.equal([...w.tex.data.keys()].some((key) => key.startsWith("brief:") || key.startsWith("helper:")), false, "its words are not kept");
});

test("a cache-stopped helper ends once on its terminal box result and keeps the cache-stop mapping", async () => {
  const w = world();
  const { runId } = await w.ask({ brief: "Fix the page." });
  await w.tick();
  // The box relaunches a stopped helper internally: the thread is still running and has no result yet.
  w.box.said[1] = { assigned: true, state: "running", steps: [], session: SESSION, result: null };
  await w.tick();
  assert.equal((await w.status(runId)).state, "running");
  w.box.said[1] = { assigned: true, state: "done", steps: [], session: SESSION, result: { status: "failed", reason: "cache-stop", report: "Low prompt cache use stopped this helper. Resume saved work in a smaller context. Do not repeat the prompt or mail another bot to recover." } };
  await w.tick();
  const ended = await w.status(runId);
  assert.equal(ended.state, "ended");
  assert.deepEqual([ended.run.result.outcome, ended.run.result.error, ended.run.result.retry], ["error", "cache-stop", false]);
  await w.tick();
  assert.equal((await w.status(runId)).state, "ended");
});

test("a start sent again is one helper: at once, after it runs, after it ended, and over a restart", async () => {
  const w = world();
  const [a, b] = await Promise.all([w.ask({ jobId: "j" }), w.ask({ jobId: "j" })]);
  assert.deepEqual([b.runId, b.already], [a.runId, true]);
  await w.tick();
  w.restart();
  assert.equal((await w.ask({ jobId: "j" })).already, true);
  await w.tick(2);
  w.box.said[1] = done();
  await w.tick();
  assert.equal((await w.ask({ jobId: "j" })).runId, a.runId);
  assert.equal(w.box.assigned.length, 1);
});

test("a later part starts only once the earlier one is dead, and an earlier one never starts again", async () => {
  const w = world();
  const first = await w.ask({ jobId: "j" });
  await w.tick();
  w.box.unkillable.add("1");
  assert.deepEqual(await w.ask({ jobId: "j", part: 2 }), { ok: false, error: "busy" });
  assert.equal((await w.status(first.runId)).state !== "ended", true);
  w.box.unkillable.clear();
  const second = await w.ask({ jobId: "j", part: 2 });
  assert.equal(second.ok, true);
  assert.equal((await w.status(first.runId)).run.result.outcome, "cancelled");
  assert.equal(w.box.alive.has("1"), false);
  assert.deepEqual(await w.ask({ jobId: "j", part: 1 }), { ok: false, error: "superseded" });
});

test("a cancel is ok only once it is dead, by run or by job, and holds for a start that comes after it", async () => {
  const w = world();
  const { runId } = await w.ask({ jobId: "j" });
  await w.tick();
  w.box.unkillable.add("1");
  assert.deepEqual(await w.tex.runner.cancelHelper({ jobId: "j", part: 1 }), { ok: false, error: "busy" });
  assert.equal(w.box.commands.some((each) => each.line.includes("thread-stop/1")), true);
  w.box.unkillable.clear();
  await w.tick();
  assert.deepEqual([(await w.status(runId)).run.result.outcome, await w.tex.runner.cancelHelper({ runId })], ["cancelled", { ok: true }]);
  assert.deepEqual(await w.tex.runner.cancelHelper({ jobId: "late", part: 2 }), { ok: true });
  assert.deepEqual(await w.ask({ jobId: "late", part: 2 }), { ok: false, error: "cancelled" });
  assert.equal((await w.ask({ jobId: "late", part: 3 })).ok, true);
  const early = await w.ask({ jobId: "early" });
  assert.deepEqual(await w.tex.runner.cancelHelper({ runId: early.runId }), { ok: true }, "stopped before the box had it");
  await w.tick();
  assert.equal(w.box.assigned.some((each) => each.group === "3"), false);
});

test("a run this bot doesn't have is gone, to every verb", async () => {
  const w = world();
  const runId = `bx_${"0".repeat(32)}`;
  for (const said of [w.status(runId), w.tex.runner.cancelHelper({ runId }), w.tex.runner.messageHelper({ runId, messageId: "m", text: "hi" })]) assert.deepEqual(await said, { ok: false, error: "gone" });
});

test("a message reaches it once, however often it is sent, and none reaches one that ended", async () => {
  const w = world();
  const { runId } = await w.ask();
  const send = (messageId, text = "Use the other branch.") => w.tex.runner.messageHelper({ runId, messageId, text, from: "Nora" });
  assert.deepEqual(await send("m1"), { ok: true, state: "queued" });
  await w.tick(2);
  await send("m1");
  await send("m2", "y".repeat(3000));
  await w.tick(2);
  assert.deepEqual(w.box.nudges.map((each) => each.text.length), ["Nora: Use the other branch.".length, 1900, 1106]);
  assert.equal(JSON.stringify([...w.tex.data]).includes("other branch"), false, "its words go once the box has them");
  w.box.said[1] = done();
  await w.tick();
  assert.deepEqual(await send("m3"), { ok: false, error: "ended" });
});

test("the box's grants are ended by name when it closes, each refresh's included, and the asking run's never is", async (t) => {
  const w = world();
  await w.ask();
  await w.tick();
  t.mock.timers.setTime(NOW + REFRESH_MS + 1);
  await w.tick();
  w.box.said[1] = done();
  await w.tick();
  assert.equal(w.box.running, true, "it waits a while for the next one");
  t.mock.timers.setTime(NOW + REFRESH_MS + IDLE_MS + 20_000);
  await w.tick();
  assert.equal(w.box.running, false);
  assert.deepEqual(w.ends(), [["1", "2"].map((each) => each.padStart(64, "0"))]);
  assert.deepEqual([...w.gateway.live], [ASKING]);
  assert.equal(w.tex.data.has("texBox"), false);
});

for (const [name, answer, last] of [
  ["a launch that failed", { harness: "claude-code", env: null }, "tool"],
  ["a tool Tex can't drive here", { harness: "antigravity" }, "tool"],
]) {
  test(`${name} ends the grant it was handed, by name, and tells the helper`, async () => {
    const w = world({ start: () => answer });
    const { runId } = await w.ask();
    await w.tick();
    assert.deepEqual([(await w.status(runId)).run.result.error, w.ends(), [...w.gateway.live]], [last, [["1".padStart(64, "0")]], [ASKING]]);
  });
}

test("an object that stopped while opening a box ends that box's grant by name and starts the helper once", async () => {
  const w = world();
  await w.ask();
  await w.tex.storage.put("texBox", { id: "x", owner: WHO.owner, state: "opening", grants: ["9".repeat(64)] });
  w.gateway.live.add("9".repeat(64));
  await w.tick();
  assert.deepEqual([w.ends(), w.box.assigned.length], [[["9".repeat(64)]], 1]);
});

test("a gateway that names no grant opens no box, and no end is sent for it", async () => {
  const w = world({ start: () => ({ grant: undefined }) });
  await w.ask();
  await w.tick();
  assert.deepEqual([w.ends(), w.box.starts, w.gateway.live.has(ASKING)], [[], 0, true]);
});

test("a box that died loses its helpers, says so once, and its grant ends by name", async () => {
  const w = world();
  const { runId } = await w.ask();
  await w.tick();
  await w.box.container.destroy();
  const waiting = await w.ask();
  await w.tick();
  const { result } = (await w.status(runId)).run;
  assert.deepEqual([result.outcome, result.retry, w.ends()], ["lost", true, [["1".padStart(64, "0")]]]);
  assert.deepEqual([w.box.starts, w.box.assigned.length, (await w.status(waiting.runId)).state], [2, 2, "starting"], "one the box never had goes to the next box");
});

test("a bot handed to another person: nothing one asked for runs on the other's grant, and the first one's is ended as theirs", async () => {
  const w = world();
  const running = await w.ask();
  await w.tick();
  const waiting = await w.ask();
  const theirs = await w.ask({ owner: "@kim" });
  await w.tick();
  assert.deepEqual([(await w.status(running.runId)).run.result.outcome, (await w.status(waiting.runId)).run.result.outcome], ["lost", "lost"]);
  const calls = w.gateway.calls.map(({ path, body }) => [path, body.owner]);
  assert.deepEqual(calls, [["/runner/start", "@nora"], ["/runner/end", "@nora"], ["/runner/start", "@kim"]]);
  assert.deepEqual([w.box.starts, w.box.assigned.map((each) => each.group), (await w.status(theirs.runId)).ok], [2, ["1", "3"], true]);
});

test("an end that wasn't confirmed is sent again, still by name, until the grant has run out", async (t) => {
  for (const how of ["silent", "failed"]) {
    t.mock.timers.setTime(NOW);
    const w = world();
    await w.ask();
    await w.tick();
    w.gateway.endFails = how;
    await w.box.container.destroy();
    await w.tick();
    assert.deepEqual([w.gateway.live.size, w.tex.storage.alarm], [2, NOW + END_RETRY_MS], how);
    w.restart();
    w.gateway.endFails = null;
    await w.tick();
    assert.deepEqual([[...w.gateway.live], w.tex.data.has("texEnds")], [[ASKING], false]);
    assert.equal(w.ends().every((each) => each.length === 1), true);
    w.gateway.endFails = how;
    await w.ask();
    await w.tick();
    await w.box.container.destroy();
    await w.tick();
    t.mock.timers.setTime(NOW + 61 * 60_000);
    await w.tick();
    assert.equal(w.tex.data.has("texEnds"), false, "it has expired by itself");
  }
});

test("a tool this box can't run is refused at once, with those it can", async () => {
  const w = world();
  assert.deepEqual(await w.ask({ tool: "antigravity" }), { ok: false, error: "tool", tools: ["claude-code", "codex"] });
  await w.ask();
  await w.tick();
  assert.deepEqual(await w.ask({ tool: "codex" }), { ok: false, error: "tool", tools: ["claude-code"] });
});

test("a helper past its time is stopped, and one a deaf box won't let go ends with the box", async (t) => {
  const w = world();
  const slow = await w.ask({ deadline: NOW + 60_000 });
  const beside = await w.ask();
  await w.tick();
  t.mock.timers.setTime(NOW + 60_000);
  w.box.deaf = true;
  await w.tick();
  assert.equal((await w.status(slow.runId)).state === "ended", false);
  t.mock.timers.setTime(NOW + 60_000 + STUCK_MS);
  await w.tick();
  w.box.deaf = false;
  await w.tick();
  const [a, b] = await Promise.all([w.status(slow.runId), w.status(beside.runId)]);
  assert.deepEqual([a.run.result.outcome, b.run.result.outcome, w.box.running], ["limit", "lost", false]);
});

test("a box that can't open is tried twice more, and then the helper is told", async () => {
  // What can pass: a busy workspace, OpenRouter's list unread, or a model with no company for a moment.
  for (const skip of ["workspace busy", "models unread", "no model"]) {
    const w = world({ start: () => ({ skip }) });
    const { runId } = await w.ask();
    for (const wait of OPEN_RETRY_MS) {
      await w.tick();
      assert.equal(w.tex.storage.alarm, NOW + wait, skip);
      assert.equal((await w.status(runId)).state, "starting", skip);
    }
    await w.tick();
    assert.deepEqual([(await w.status(runId)).run.result.error, w.ends()], [skip.replace(" ", "-"), []]);
  }
});

test("a box from before the pool is not used, nor the copy it came from", async () => {
  const w = world();
  w.box.pool = false;
  await w.tex.storage.put("workspace", { snapshot: { id: "old" }, image: "old", at: 1 });
  await w.ask();
  await w.tick();
  assert.deepEqual([w.tex.data.has("workspace"), w.box.running, w.ends().length], [false, false, 1]);
  w.box.pool = true;
  await w.tick();
  assert.equal(w.box.assigned.length, 1);
});

test("at its sign-in's limit a box takes no more, and what waits goes to the next one", async () => {
  const w = world();
  const first = await w.ask();
  await w.tick();
  w.box.said[1] = { ...done(), result: { status: "failed", reason: "error", report: "You've hit your weekly limit" } };
  const second = await w.ask();
  await w.tick();
  assert.deepEqual([(await w.status(first.runId)).run.result.error, w.box.assigned.length], ["usage-limit", 1]);
  await w.tick(2);
  assert.deepEqual([w.box.starts, w.box.assigned.length, (await w.status(second.runId)).ok], [2, 2, true]);
  assert.equal(w.ends().every((each) => each?.length > 0), true);
});

test("its cost goes on the bot's own ledger, once, and the day's limit stops a start with the usual mail", async () => {
  let paused = false;
  const w = world({ start: () => (paused ? { paused: true, mailed: true } : {}) });
  await w.main().storage.put("queue", [{ type: "mail", id: "1" }]);
  const before = structuredClone([...w.main().data]);
  await w.ask();
  await w.tick();
  w.box.usageByModel = { "claude-sonnet-5-5": { input_tokens: 1000, output_tokens: 1000 } };
  await w.tick();
  const { spentUsd, runs } = w.main().data.get("ledger");
  assert.equal(spentUsd > 0 && runs === 1, true);
  await w.tick(3);
  assert.deepEqual([w.main().data.get("ledger").spentUsd, w.main().data.get("ledger").runs], [spentUsd, 1]);
  await w.box.container.destroy();
  paused = true;
  const { runId } = await w.ask();
  await w.tick();
  const { result } = (await w.status(runId)).run;
  assert.deepEqual([result.error, result.retry, w.main().data.get("ledger").pausedMailed], ["daily-limit", false, true]);
  assert.equal(w.gateway.calls.filter((each) => each.path === "/runner/start").at(-1).body.spentUsd, spentUsd);
  assert.deepEqual([...w.main().data].filter(([key]) => !["ledger", "texSpend"].includes(key)), before, "nothing else of the bot's own object moves");
  assert.equal(w.main().box.starts, 0);
});

const countedUsd = (w) => [...w.gateway.counted.values()].reduce((sum, usd) => sum + usd, 0);
const used = (tokens) => ({ "claude-sonnet-5-5": { input_tokens: tokens, output_tokens: tokens } });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("what the box spends is told to the bot's one count, each part once, whatever goes missing", async () => {
  for (const fails of [null, "silent", "refused"]) {
    const w = world();
    await w.ask();
    await w.tick();
    w.gateway.spendFails = fails;
    for (const tokens of [1000, 2000, 5000]) {
      w.box.usageByModel = used(tokens);
      await w.tick(2);
    }
    assert.equal(w.tex.data.get("texReports")?.length ?? 0, fails ? 1 : 0);
    w.restart();
    w.gateway.spendFails = null;
    await w.tick(3);
    near(countedUsd(w), w.main().data.get("texSpend").usd);
    assert.equal(w.tex.data.has("texReports"), false);
    const calls = w.gateway.calls.filter((each) => each.path === "/runner/spend");
    assert.equal(calls.every(({ body }) => body.owner === "@nora" && body.bot === "ledger" && body.workspaceId === "ws_1" && body.usd > 0), true);
    const told = calls.length;
    await w.tick(3);
    assert.equal(w.gateway.calls.filter((each) => each.path === "/runner/spend").length, told, "nothing new, nothing sent");
  }
});

test("a box that closes with its spend untold tells it later, and gives up after its time", async (t) => {
  for (const back of [true, false]) {
    const w = world();
    const { runId } = await w.ask();
    await w.tick();
    w.gateway.spendFails = "refused";
    w.box.usageByModel = used(1000);
    await w.tick();
    await w.tex.runner.cancelHelper({ runId });
    w.box.usageByModel = used(3000);
    t.mock.timers.tick(IDLE_MS + 1);
    await w.tick(2);
    assert.equal(w.box.running, false);
    assert.equal(w.tex.data.get("texReports").length > 0 && w.tex.storage.alarm > Date.now(), true);
    if (back) w.gateway.spendFails = null;
    else t.mock.timers.tick(REPORT_MS + 1);
    await w.tick();
    assert.equal(w.tex.data.has("texReports"), false);
    if (back) near(countedUsd(w), w.main().data.get("texSpend").usd);
  }
});

test("no secret is kept, or reaches the box", async (t) => {
  const w = world();
  await w.ask();
  await w.tick();
  t.mock.timers.setTime(NOW + REFRESH_MS + 1);
  await w.tick(2);
  assert.equal(w.box.hosts.get("mcp.example.invalid").value, SECRET, "it is added outside the box");
  assert.equal(JSON.stringify([...w.tex.data]).includes("cat_fake"), false);
  assert.equal(JSON.stringify(w.box.commands).includes("cat_fake"), false);
  assert.equal(w.gateway.calls.filter((each) => each.path === "/runner/start").every((each) => each.body.helper === true), true);
});

test("what ended a week ago is forgotten", async (t) => {
  const w = world();
  const { runId } = await w.ask();
  await w.tex.runner.cancelHelper({ runId });
  await w.tick();
  assert.equal((await w.status(runId)).ok, true);
  t.mock.timers.setTime(NOW + KEEP_MS + 1);
  await w.tick();
  assert.deepEqual(await w.status(runId), { ok: false, error: "gone" });
});

test("an ask with an extra field, a wrong id or too many words is refused", () => {
  const who = { workspaceId: "ws_1", bot: "ledger" };
  const assign = { ...who, owner: "@nora", botName: "Ledger", jobId: "j", part: 1, brief: "Do it." };
  const runId = `bx_${"a".repeat(32)}`;
  assert.equal(askOf("/tex/assign", JSON.stringify(assign)).title, "Task");
  assert.ok(askOf("/tex/assign", JSON.stringify({ ...assign, brief: "\u0001".repeat(200_000) })));
  assert.ok(askOf("/tex/deliver", JSON.stringify({ ...who, runId, messageId: "m", text: "hi" })));
  for (const [path, body] of [
    ["/tex/assign", { ...assign, workspaceId: "ws:2" }], ["/tex/assign", { ...assign, bot: "tex:ledger" }], ["/tex/assign", { ...assign, part: 0 }],
    ["/tex/assign", { ...assign, jobId: "a:b" }], ["/tex/assign", { ...assign, resumeSession: "../../x" }], ["/tex/assign", { ...assign, title: "a\nb" }],
    ["/tex/assign", { ...assign, brief: "x".repeat(200_001) }], ["/tex/assign", { ...assign, env: {} }],
    ["/tex/status", { ...who, runId: "bx_1" }], ["/tex/status", who], ["/tex/deliver", { ...who, runId, messageId: "a/b", text: "hi" }],
    ["/tex/deliver", { ...who, runId, messageId: "m", text: "x".repeat(4001) }], ["/tex/cancel", who], ["/tex/cancel", { ...who, runId, jobId: "j", part: 1 }],
  ]) assert.equal(askOf(path, JSON.stringify(body)), null, `${path} ${JSON.stringify(body).slice(0, 120)}`);
  assert.equal(WHO.bot, "ledger");
});

test("a helper box opens and renews with the runner's GitHub routing props on the GitHub injects", async (t) => {
  let starts = 0;
  const w = world({
    env: { GITHUB_READ_CACHE: "1", GITHUB_CALL_RESERVE: "log" },
    start: () => {
      starts += 1;
      return {
        secrets: [
          { host: "mcp.example.invalid", header: "Authorization", value: SECRET },
          { host: "api.github.com", header: "Authorization", value: `Bearer fake-gh-${starts}` },
          { host: "github.com", header: "Authorization", value: `Bearer fake-git-${starts}` },
        ],
      };
    },
  });
  await w.ask();
  await w.tick();
  const boxId = w.tex.data.get("texBox").id;
  for (const [host, prefix] of [["api.github.com", "Bearer fake-gh-"], ["github.com", "Bearer fake-git-"]]) {
    const props = w.box.hosts.get(host);
    assert.deepEqual([props.value, props.runnerKey, props.runKey, props.cacheEnabled, props.reserveMode], [prefix + "1", "tex-runner-1", boxId, true, "log"], host);
  }
  t.mock.timers.setTime(NOW + REFRESH_MS + 1);
  await w.tick();
  assert.equal(starts, 2);
  for (const [host, prefix] of [["api.github.com", "Bearer fake-gh-"], ["github.com", "Bearer fake-git-"]]) {
    const props = w.box.hosts.get(host);
    assert.deepEqual([props.value, props.runnerKey, props.runKey, props.cacheEnabled, props.reserveMode], [prefix + "2", "tex-runner-1", boxId, true, "log"], host);
  }
});

test("with Bots turned off every helper of the bot is stopped, and it is not said to be until all are dead", async () => {
  const w = world();
  const one = await w.ask({ jobId: "j", part: 1 });
  const two = await w.ask({ jobId: "k", part: 1 });
  await w.tick();
  w.box.unkillable.add("1");
  assert.equal((await w.tex.runner.cancelHelper({ all: true })).ok, false);
  w.box.unkillable.clear();
  assert.deepEqual(await w.tex.runner.cancelHelper({ all: true }), { ok: true });
  for (const { runId } of [one, two]) assert.equal((await w.status(runId)).run.result.outcome, "cancelled");
  assert.deepEqual(await w.tex.runner.cancelHelper({ all: true }), { ok: true }, "nothing left");
  const said = (body) => askOf("/tex/cancel", JSON.stringify({ workspaceId: WHO.workspaceId, bot: WHO.bot, ...body }));
  assert.equal(said({ all: true })?.all, true);
  for (const wrong of [{ all: false }, { all: "true" }, { all: true, runId: one.runId }, { all: true, jobId: "j", part: 1 }]) assert.equal(said(wrong), null, JSON.stringify(wrong));
});

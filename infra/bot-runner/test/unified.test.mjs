import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildLimit, correctiveHint, orient, work, refresh } from "../src/work.mjs";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
import { helperAgentsOf, promptOf, runCommand } from "../src/scripts.js";

// `work helpers` holds its answer while every group runs (HELPERS_HOLD_MS); tests answer at once unless they set it.
process.env.WORK_HELPERS_HOLD_MS = "0";

function setup(t, items, projects = []) {
  const blocks = [];
  const dir = mkdtempSync(join(tmpdir(), "runner-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const call = (fields) =>
    orient("https://test.invalid/mcp", "worker", fields, async (_, init) => {
      const { params } = JSON.parse(init.body);
      assert.equal(params.name, "orient");
      assert.equal(params.arguments.for, "worker");
      assert.equal(params.arguments.work, true);
      const { block, ...rest } = params.arguments;
      if (block) {
        // The gateway keeps the blocker on the ask (`askBlockers.js`): the item it names reads as blocked from now on.
        let found = null;
        for (const item of items) {
          const [task] = JSON.parse((await workList("worker", { items: [item], cursor: 5 }, {})).content[0].text).tasks;
          if (task.id === block.id && task.version === block.version && !item.lifecycle) found = item;
        }
        if (found) Object.assign(found, { state: "blocked", blocker: { owner: block.on, doneWhen: null, due: block.until } });
        blocks.push(block);
        return Response.json({ result: await workList("worker", { items, projects, cursor: 5 }, { blocked: found !== null }) });
      }
      const result = await workList("worker", { items, projects, cursor: 5 }, rest);
      return Response.json({ result });
    });
  return {
    dir,
    blocks,
    invoke: (...args) => work(dir, call, args),
    signal: (n, signal) => writeFileSync(join(dir, "inbox", n + ".json"), JSON.stringify(signal)),
  };
}

test("22 items, two signals, all pages classified, duplicate claims rejected and acknowledgements leave work open", async (t) => {
  const items = Array.from({ length: 22 }, (_, i) => ({ note: "project-" + i + ".md", kind: "doc", thread: "lifecycle:code", at: i }));
  items[1].lifecycle = { state: "blocked" };
  const { invoke, signal, dir } = setup(t, items);
  for (let i = 0; i < 2; i++) signal(i, { type: "wake", version: String(i) });
  assert.equal(await invoke("start"), "pending");
  const list = await invoke("list");
  assert.equal(list.length, 21);
  const id = list[0].claim;
  await invoke("claim", id);
  await assert.rejects(invoke("claim", id));
  await assert.rejects(invoke("verified", id, "acknowledged"));
  assert.equal(await invoke("end"), "pending");
  assert.ok(existsSync(join(dir, "continue")));
  await invoke("verified", id, "verified test report");
  for (const item of list.slice(1)) {
    await invoke("claim", item.claim);
    await invoke("blocked", item.claim, "release-owner", "Publish a signed test report", "2027-01-15", "owner approval recorded in thread");
  }
  assert.equal(await invoke("end"), "idle");
  assert.equal(existsSync(join(dir, "continue")), false);
});

test("a blocker needs an owner, resolution condition, valid deadline and durable evidence", async (t) => {
  const { invoke } = setup(t, [{ kind: "doc", note: "project.md" }]);
  await invoke("start");
  const [row] = await invoke("list");
  await invoke("claim", row.claim);
  for (const args of [
    ["waiting on a review"],
    ["", "Upload fix", "2027-01-15", "project.md#qa"],
    ["builder", " ", "2027-01-15", "project.md#qa"],
    ["builder", "Upload fix", "soon", "project.md#qa"],
    ["builder", "Upload fix", "2027-02-30", "project.md#qa"],
    ["builder", "Upload fix", "2027-02-30T18:30:00Z", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15T24:00:00Z", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15T25:30:00Z", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15T18:60:00Z", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15T18:30:00", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15T18:30:00-05:00", "project.md#qa"],
    ["builder", "Upload fix", "2027-01-15"],
  ]) {
    await assert.rejects(invoke("blocked", row.claim, ...args), /Blocker required/);
    assert.equal((await invoke("claimed"))[0].claim, row.claim);
  }
  // A doc row without a lifecycle step is an inbox ask: its blocker is kept in Context.
  assert.equal(await invoke("blocked", row.claim, "builder", "Upload fix", "2027-01-15T18:30:00.125Z", "project.md#qa"), "blocked");
});

test("all harness paths carry lifecycle handling rules", () => {
  for (const unified of [true, false]) {
    for (const prompt of [
      promptOf({ unified }),
      JSON.parse(helperAgentsOf("Worker", unified)).helper.prompt,
    ]) {
      assert.match(prompt, /read-only evidence.*brief review/i);
      assert.match(prompt, /failed QA.*builder.*findings/i);
      assert.match(prompt, /retest.*fix/i);
      assert.match(prompt, /explicit objection.*mandatory/i);
      assert.match(prompt, /FYI.*approval/i);
      assert.match(prompt, /silence.*approval/i);
      assert.match(prompt, /owner.*resolution condition.*deadline/i);
      assert.match(prompt, /YYYY-MM-DDTHH:mm:ssZ/);
    }
  }
});

test("withdrawal before expiry skips the model, urgent arrivals refresh, late signals survive a partial read", async (t) => {
  const items = [];
  const { dir, invoke, signal } = setup(t, items);
  signal(1, { type: "wake" });
  assert.equal(await invoke("start"), "idle");
  items.push({ kind: "mail", note: "a.md" }, { kind: "mail", note: "b.md", urgency: "urgent" });
  const list = await invoke("refresh");
  assert.equal(list[0].note, "b.md");
  signal(2, { type: "wake" });
  assert.equal(await work(dir, async () => ({ snapshot: "a", tasks: [], total: 2 }), ["end"]), "pending");
  assert.ok(existsSync(join(dir, "inbox", "2.json")));
  assert.ok(existsSync(join(dir, "continue")));
  await assert.rejects(refresh(async () => ({ unchanged: true })));
});

test("fleet orchestrator checks work before and after the model and a wake alone never closes an ask", () => {
  const prompt = promptOf({ bot: "test", botName: "Test", cardPath: "card.md", unified: true });
  assert.match(prompt, /first action[^\n]*\/tmp\/botrun\/work overview/i);
  assert.match(prompt, /work refresh --overview/);
  assert.match(prompt, /up to 6 helper groups/);
  assert.match(promptOf({ bot: "test", unified: true, helperLimit: 4 }), /up to 4 helper groups/);
  assert.match(prompt, /work claim /);
  assert.match(prompt, /work claimed/);
  assert.doesNotMatch(prompt, /at most three helpers|list --limit 6/i);
  assert.doesNotMatch(prompt, /next-asks/);
  const run = runCommand()[2];
  assert.ok(run.indexOf("work start") < run.indexOf("claude -p"));
  assert.ok(run.indexOf("work end") > run.indexOf("claude -p"));
});

test("overview includes all 43 rows and allows parallel claims across pages", async (t) => {
  const items = Array.from({ length: 43 }, (_, i) => ({ kind: "doc", note: i + ".md", at: i }));
  items[1].lifecycle = { state: "blocked" };
  items[2].kind = "board";
  items[3].lifecycle = { roles: ["approve"] };
  items[42].priority = "p0";
  const { invoke } = setup(t, items);
  assert.equal(await invoke("start"), "pending");
  const rows = await invoke("overview");
  assert.equal(rows.length, 43);
  assert.equal(new Set(rows.map((row) => row.claim)).size, 43);
  assert.equal(rows.find((row) => row.note === "1.md").disposition, "waiting");
  assert.equal(rows.find((row) => row.note === "2.md").disposition, "info");
  assert.equal(rows.find((row) => row.note === "3.md").disposition, "review");
  const actions = rows.filter((row) => row.disposition === "actionable");
  assert.equal(actions[0].note, "42.md");
  const batch = [0, 10, 20, 30, 39].map((i) => actions[i].claim);
  const claimed = await invoke("claim", ...batch);
  assert.deepEqual(claimed.map((row) => row.claim), batch);
  const single = await invoke("claim", actions[1].claim);
  assert.equal(single.claim, actions[1].claim);
  assert.equal((await invoke("claimed")).length, 6);
  const refreshed = await invoke("refresh", "--overview");
  assert.equal(refreshed.length, 43);
  assert.equal(refreshed.filter((row) => row.status === "claimed").length, 6);
  assert.equal((await invoke("list", "--limit", "6")).length, 6);
  assert.equal((await invoke("list")).length, 35);
  await assert.rejects(invoke("list", "--limit", "0"));
});

test("an empty signal inbox accounts for untouched owner projects before reporting quiet", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const wait = async () => {
    const result = invoke("wait");
    t.mock.timers.tick(30_000);
    return result;
  };
  const projects = [
    { note: "ready.md", role: "owner" },
    { note: "blocked.md", role: "owner", status: "blocked" },
    { note: "held.md", role: "reviewer" },
  ];
  const { dir, invoke, signal } = setup(t, [{ kind: "mail", note: "ask.md" }], projects);
  assert.equal(await invoke("start"), "pending");
  const rows = await invoke("overview");
  const owner = rows.find((row) => row.note === "ready.md");
  const held = rows.find((row) => row.note === "held.md");
  const ask = rows.find((row) => row.note === "ask.md");
  assert.equal(owner.status, "unclaimed");
  assert.equal(owner.disposition, "review");
  assert.equal(rows.find((row) => row.note === "blocked.md").disposition, "waiting");

  const pending = invoke("wait");
  await invoke("claim", held.claim);
  t.mock.timers.tick(30_000);
  assert.equal(await pending, "pending: 1 actionable, 1 review unclaimed; 1 held claim");
  signal(1, { type: "wake" });
  assert.equal(await invoke("wait"), "refresh");
  await invoke("refresh", "--overview");
  await invoke("claim", owner.claim, ask.claim);
  await invoke("verified", owner.claim, "verified source outcome");
  await invoke("blocked", ask.claim, "release-owner", "Publish a signed test report", "2027-01-15", "approval needed from owner");
  assert.equal(await wait(), "pending: 0 actionable, 0 review unclaimed; 1 held claim");
  await invoke("verified", held.claim, "verified project review");
  assert.equal(await wait(), "quiet");
  assert.equal(await invoke("end"), "idle");
  assert.equal(existsSync(join(dir, "continue")), false);
});

test("batch claim rejects duplicates, held, invalid and stale keys atomically", async (t) => {
  const items = Array.from({ length: 4 }, (_, i) => ({ kind: "doc", note: i + ".md", at: i }));
  const { invoke } = setup(t, items);
  await invoke("start");
  const [held, first, second, stale] = await invoke("overview");
  await invoke("claim", held.claim);
  items.find((item) => item.note === stale.note).at = 50;
  await invoke("refresh", "--overview");
  for (const bad of [first.claim, held.claim, "invalid", stale.claim]) {
    await assert.rejects(invoke("claim", first.claim, second.claim, bad));
    assert.deepEqual((await invoke("claimed")).map((row) => row.claim), [held.claim]);
  }
  assert.equal((await invoke("claim", first.claim, second.claim)).length, 2);
});

test("the final check retries a changed page once without redoing a claimed task", async (t) => {
  const { dir, invoke } = setup(t, [{ kind: "doc", note: "a.md" }]);
  await invoke("start");
  const [item] = await invoke("list");
  await invoke("claim", item.claim);
  await invoke("verified", item.claim, "checked report");
  let reads = 0;
  const call = async ({ workPage }) => {
    reads++;
    if (workPage) throw new Error("changed");
    return { snapshot: "next", tasks: [item], total: reads === 1 ? 2 : 1, nextPage: reads === 1 ? "second" : undefined };
  };
  assert.equal(await work(dir, call, ["end"]), "idle");
  assert.equal(reads, 3);
  assert.equal(existsSync(join(dir, "continue")), false);
  reads = 0;
  // Four quick tries, then the five waits for a deploy's restart (`RESTART_RETRY_DELAYS_MS`), then it gives up.
  assert.equal(await work(dir, async () => { reads++; throw Error("failure"); }, ["end"], { sleep: async () => {} }), "pending");
  assert.equal(reads, 9);
  assert.ok(existsSync(join(dir, "continue")));
  assert.equal(readFileSync(join(dir, "inbox-stage"), "utf8"), "end");
});

test("only fixed corrective hints reach the orchestrator", async (t) => {
  const { correctiveHint } = await import("../src/work.mjs");
  const { invoke } = setup(t, [{ kind: "doc", note: "a.md" }]);
  await invoke("start");
  const [item] = await invoke("list");
  const check = (re) => (error) => re.test(correctiveHint(error));
  await assert.rejects(invoke("verified", item.claim, "test report"), check(/claim field/));
  await assert.rejects(invoke("claim", "stale"), check(/stale/));
  await invoke("claim", item.claim);
  await assert.rejects(invoke("claim", item.claim), check(/already claimed/));
  await assert.rejects(invoke("verified", item.claim, "noted"), check(/evidence/));
  assert.doesNotMatch(correctiveHint(Error("example-private-text")), /example-private-text/);
});

test("claimed recovers all three exact keys after revision and withdrawal without unlocking or settling newer work", async (t) => {
  const items = Array.from({ length: 4 }, (_, i) => ({ note: i + ".md", kind: "mail", thread: "t_" + i, at: i, from: "sender" }));
  const { invoke } = setup(t, items);
  await invoke("start");
  const [changed, gone, same, next] = await invoke("list");
  for (const row of [changed, gone, same]) {
    const result = await invoke("claim", row.claim);
    assert.equal(result.claim, row.claim);
  }
  items[0].at = 10;
  items.splice(1, 1);
  await invoke("refresh");
  const held = await invoke("claimed");
  assert.deepEqual(held.map((row) => row.claim), [changed.claim, gone.claim, same.claim]);
  assert.deepEqual(held.map((row) => row.stale), [true, true, false]);
  assert.equal(held[1].thread, gone.thread);
  assert.equal(held[1].kind, gone.kind);
  assert.ok(!("from" in held[1]));
  await assert.rejects(invoke("claim", same.claim), /Unavailable/);
  await assert.rejects(invoke("verified", same.id, "old evidence"), /No claim/);
  for (const row of [changed, gone]) {
    await assert.rejects(invoke("verified", row.claim, "old evidence"), /Stale claim/);
    await assert.rejects(invoke("blocked", row.claim, "old evidence"), /Stale claim/);
  }
  assert.equal((await invoke("claimed")).length, 3);
  await invoke("retry", changed.claim, "revision changed");
  const revision = (await invoke("list")).find((row) => row.id === changed.id);
  assert.notEqual(revision.claim, changed.claim);
  await assert.rejects(invoke("verified", revision.claim, "old evidence"), /No claim/);
  await invoke("claim", revision.claim);
  await assert.rejects(invoke("verified", changed.claim, "old evidence"), /No claim/);
  await invoke("retry", gone.claim, "withdrawn while working");
  await invoke("verified", same.claim, "report checked");
  assert.deepEqual((await invoke("claimed")).map((row) => row.claim), [revision.claim]);
  assert.deepEqual((await invoke("list")).map((row) => row.claim), [next.claim]);
});

test("urgent reviews lead the refreshed overview without hiding actionable work", async (t) => {
  const reviews = Array.from({ length: 8 }, (_, i) => ({ kind: "doc", note: i + ".md", priority: "p0", lifecycle: { roles: ["approve"] } }));
  const actions = Array.from({ length: 4 }, (_, i) => ({ kind: "mail", note: "mail-" + i + ".md", at: i + 1 }));
  const { invoke } = setup(t, [...reviews, ...actions]);
  await invoke("start");
  for (const row of reviews.slice(0, 5)) row.urgency = "urgent";
  const next = await invoke("refresh", "--overview");
  assert.deepEqual(new Set(next.slice(0, 5).map((row) => row.note)), new Set(reviews.slice(0, 5).map((row) => row.note)));
  assert.equal(next.filter((row) => row.disposition === "actionable").length, 4);
  assert.equal((await invoke("list", "--limit", "1"))[0].urgency, "urgent");
});

function setHelperLimit(t, value) {
  const old = process.env.INBOX_HELPER_LIMIT;
  const set = (limit) => {
    if (limit === undefined) delete process.env.INBOX_HELPER_LIMIT;
    else process.env.INBOX_HELPER_LIMIT = limit;
  };
  set(value);
  t.after(() => set(old));
}

test("seven assignments can share one of six helper groups until its last claim is settled", async (t) => {
  setHelperLimit(t, undefined);
  const items = Array.from({ length: 43 }, (_, i) => ({ kind: "doc", note: i + ".md", at: i }));
  const { invoke } = setup(t, items);
  await invoke("start");
  const rows = await invoke("overview");
  const keys = rows.slice(0, 7).map((row) => row.claim);
  await invoke("claim", ...keys);
  for (const row of rows.slice(7, 12)) await invoke("claim", row.claim);
  const held = await invoke("claimed");
  assert.equal(held.length, 12);
  assert.ok(held[0].group);
  assert.equal(new Set(held.map((row) => row.group)).size, 6);
  assert.ok(held.slice(0, 7).every((row) => row.group === held[0].group));
  await assert.rejects(invoke("claim", rows[12].claim, rows[13].claim), /Helper limit/);
  assert.equal((await invoke("overview")).length, 43);
  for (const claim of keys.slice(0, 6)) await invoke("verified", claim, "tested result");
  items[6].at = 100;
  await invoke("refresh", "--overview");
  const stale = (await invoke("claimed")).find((row) => row.claim === keys[6]);
  assert.ok(stale.stale);
  assert.equal(stale.group, held[0].group);
  await assert.rejects(invoke("claim", rows[12].claim), /Helper limit/);
  await assert.rejects(invoke("verified", stale.claim, "stale report"), /Stale claim/);
  await invoke("retry", stale.claim, "check revised task");
  await invoke("claim", rows[12].claim, rows[13].claim);
  assert.equal(new Set((await invoke("claimed")).map((row) => row.group)).size, 6);
});

test("helper limit accepts 1 through 6 and falls back to six for invalid values", async (t) => {
  for (const [value, limit] of [["1", 1], ["4", 4], ["6", 6], ["7", 6], ["12", 6], ["0", 6], ["2.5", 6], ["9abc", 6]]) {
    await t.test(value, async (t) => {
      setHelperLimit(t, value);
      const { invoke } = setup(t, Array.from({ length: 15 }, (_, i) => ({ kind: "doc", note: i + ".md" })));
      await invoke("start");
      const rows = await invoke("overview");
      for (const row of rows.slice(0, limit)) await invoke("claim", row.claim);
      await assert.rejects(invoke("claim", rows[limit].claim), /Helper limit/);
      assert.equal((await invoke("claimed")).length, limit);
      await invoke("blocked", rows[0].claim, "release-owner", "Publish a signed test report", "2027-01-15", "waiting on owner");
      await invoke("claim", rows[limit].claim);
    });
  }
});

test("managed helpers reconcile the addressed thread without self-referral or blanket closure", async () => {
  const { googlePrompt } = await import("../src/prompts.js");
  for (const prompt of [promptOf({ unified: true }), JSON.parse(helperAgentsOf("Worker", true)).helper.prompt, googlePrompt("worker", "card.md")]) {
    assert.match(prompt, /same principal.*one vote/i);
    assert.match(prompt, /original thread.*reply_to/i);
    assert.match(prompt, /never close the whole note/i);
    // An ask settled without a reply closes its own thread, or it is listed again every run (Workhorse, 2026-12-19:
    // 31 answered rows came back each run and the bot parked).
    assert.match(prompt, /needs no reply.*close: "<thread id>"/i);
    assert.match(prompt, /existing open ask.*before sending/i);
  }
});

test("a verified result still owed in the inbox gets one delivery review per version", async t => {
  const mail = { kind: "mail", note: "inbox.md", thread: "t_one", at: 1 };
  const items = [mail, { ...mail, thread: "t_answered" }, { ...mail, thread: "t_blocked" }];
  const { invoke } = setup(t, items);
  await invoke("start");
  const rows = await invoke("list");
  const key = thread => rows.find(row => row.thread === thread).claim;
  for (const row of rows) {
    await invoke("claim", row.claim);
    if (row.thread === "t_blocked") await invoke("blocked", row.claim, "Lead", "Review", "2027-03-01", "record.md");
    else await invoke("verified", row.claim, "existing report on file");
  }
  items.splice(1, 1);
  const overview = await invoke("refresh", "--overview");
  const pending = await invoke("list");
  assert.deepEqual(pending.map(row => row.claim), [key("t_one")]);
  assert.equal(overview.find(row => row.thread === "t_one").deliveryReview, true);
  // Its blocker now lives on the ask in Context: the next read shows it waiting on its owner.
  assert.equal(overview.find(row => row.thread === "t_blocked").disposition, "waiting");
  assert.equal(overview.find(row => row.thread === "t_blocked").blocker.owner, "Lead");
  assert.equal((await invoke("claim", key("t_one"))).deliveryReview, true);
  await invoke("verified", key("t_one"), "reply already in original thread");
  assert.deepEqual(await invoke("refresh"), []);
  mail.at++;
  const [newer] = await invoke("refresh");
  assert.notEqual(newer.claim, key("t_one"));
  assert.equal(newer.deliveryReview, undefined);
});

test("all managed adapters share dispatch policy and configured capacity", async () => {
  const { harnesses } = await import("../src/harnesses.js");
  for (const helperLimit of [1, 4, 6]) {
    const args = { unified: true, bot: "worker", botName: "Worker", cardPath: "card.md", helperLimit };
    for (const adapter of Object.values(harnesses)) {
      const prompt = adapter.prompt(args);
      assert.ok(prompt.includes(promptOf(args)));
      assert.match(prompt, new RegExp("up to " + helperLimit + " helper groups"));
      assert.match(prompt, /work dispatch/);
    }
  }
});

test("dispatch reserves a wave atomically and holds each slot until its helper exits", async t => {
  setHelperLimit(t, "2");
  const { dir, invoke } = setup(t, Array.from({ length: 4 }, (_, i) => ({
    kind: "doc", note: i + ".md", thread: "lifecycle:qa", at: i,
  })));
  await invoke("start");
  const [a,b,c,d] = (await invoke("list")).map(row => row.claim);
  await assert.rejects(invoke("dispatch", a, "+", b, "+", c), /Helper limit/);
  await assert.rejects(invoke("dispatch", a, "+", a));
  assert.deepEqual(await invoke("claimed"), []);
  await invoke("dispatch", a, b, "+", c);
  await assert.rejects(invoke("verified", a, "too early to verify"), /running/);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  assert.match(await invoke("wait"), /helper results ready/);
  await invoke("verified", a, "test report passed");
  await assert.rejects(invoke("dispatch", d), /Helper limit/);
  await invoke("verified", b, "test report passed");
  await invoke("dispatch", d);
  assert.deepEqual((await invoke("helpers")).map(h => h.group), [2,3]);
});

test("work helpers holds its answer while every group runs, and answers as soon as one reports", async t => {
  const { invoke, dir } = setup(t, Array.from({ length: 2 }, (_, i) => ({ kind: "doc", note: i + ".md", thread: "lifecycle:qa", at: i })));
  await invoke("start");
  const [a, b] = (await invoke("list")).map(row => row.claim);
  await invoke("dispatch", a, "+", b);
  process.env.WORK_HELPERS_HOLD_MS = "1500";
  t.after(() => { process.env.WORK_HELPERS_HOLD_MS = "0"; });
  let started = Date.now();
  assert.deepEqual((await invoke("helpers")).map(h => h.status), ["running", "running"]);
  assert.ok(Date.now() - started >= 1400, "an all-running answer waited for the hold");
  process.env.WORK_HELPERS_HOLD_MS = "60000";
  setTimeout(() => writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" })), 300);
  started = Date.now();
  assert.deepEqual((await invoke("helpers")).map(h => h.status), ["done", "running"]);
  assert.ok(Date.now() - started < 5000, "a result ends the hold");
});

test("after 110 minutes work helpers and work wait say wrap up, so the orchestrator ends before the 2-hour stop", async t => {
  const { invoke, dir } = setup(t, Array.from({ length: 2 }, (_, i) => ({ kind: "doc", note: i + ".md", thread: "lifecycle:qa", at: i })));
  await invoke("start");
  const [a, b] = (await invoke("list")).map(row => row.claim);
  await invoke("dispatch", a, "+", b);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  const file = join(dir, "tasks.json");
  const state = JSON.parse(readFileSync(file, "utf8"));
  // Before the wrap-up time the answer is the groups alone, and wait keeps its usual answers.
  assert.equal((await invoke("helpers")).some(row => row.note), false);
  assert.doesNotMatch(await invoke("wait"), /wrap up/);
  writeFileSync(file, JSON.stringify({ ...state, startedAt: Date.now() - 111 * 60_000 }));
  process.env.WORK_HELPERS_HOLD_MS = "60000";
  t.after(() => { process.env.WORK_HELPERS_HOLD_MS = "0"; });
  const started = Date.now();
  const answer = await invoke("helpers");
  assert.ok(Date.now() - started < 5000, "no hold once it is time to wrap up");
  assert.deepEqual(answer.slice(0, 2).map(h => h.status), ["done", "running"]);
  assert.match(answer[2].note, /^wrap up:/);
  assert.match(await invoke("wait"), /^wrap up:/);
});

test("a blocker is kept on the ask in Context, so the next run skips it until it lapses or new mail arrives", async t => {
  const item = {kind:"mail",note:"owner.md",thread:"t_x",at:1};
  const first = setup(t,[item]);
  await first.invoke("start");
  const [{claim}] = await first.invoke("list");
  await first.invoke("claim",claim);
  const deadline = new Date(Date.now()+3600000).toISOString().replace(/\.\d{3}/,"");
  assert.equal(await first.invoke("blocked",claim,"Owner","Wait for approval",deadline,"private reference"), "blocked");
  // Only who it waits on and until when reach Context: never the condition or the reference.
  assert.equal(first.blocks.length, 1);
  assert.deepEqual(Object.keys(first.blocks[0]).sort(), ["id","on","until","version"]);
  assert.equal(first.blocks[0].on, "Owner");
  assert.ok(first.blocks[0].until <= Date.now() + 86400000);
  assert.doesNotMatch(JSON.stringify(first.blocks[0]), /approval|reference|t_x/i);
  assert.equal(existsSync(join(first.dir,"blocked.json")), false);
  // A fresh container reads the ask as waiting with its blocker and has nothing to do.
  const next = setup(t,[item]);
  assert.equal(await next.invoke("start"),"idle");
  assert.deepEqual(await next.invoke("list"),[]);
  assert.equal((await next.invoke("overview"))[0].disposition,"waiting");
  // Lifecycle steps carry their own blocker: kept for the run, not sent.
  const step = setup(t,[{kind:"doc",note:"p.md",thread:"lifecycle:code",lifecycle:{step:"code",state:"active"}}]);
  await step.invoke("start");
  const [row] = await step.invoke("list");
  await step.invoke("claim", row.claim);
  assert.match(await step.invoke("blocked",row.claim,"Owner","Wait",deadline,"ref"), /^blocked \(kept for this run only/);
});

test("ready code gets a slot ahead of routine reviews within priority", async t => {
  const {invoke}=setup(t,[{kind:"doc",note:"build.md",thread:"lifecycle:code",lifecycle:{step:"code",state:"active"},priority:"p1"}],
    [{path:"old.md",priority:"p1",due:1}]);
  await invoke("start");
  assert.equal((await invoke("list"))[0].note,"build.md");
});

test("no new helper group after 100 minutes, so the run ends before the 2-hour stop", async t => {
  const { dir, invoke } = setup(t, [{ kind: "doc", note: "a.md", thread: "lifecycle:code", at: 1 }]);
  await invoke("start");
  const [{ claim }] = await invoke("list");
  const file = join(dir, "tasks.json");
  const state = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...state, startedAt: Date.now() - 101 * 60_000 }));
  await assert.rejects(invoke("dispatch", claim), /Late/);
  assert.deepEqual(await invoke("claimed"), []);
});

test("an overdue lifecycle step comes before p0 mail, and any step before mail", async t => {
  const past = Date.now() - 3600000;
  const { invoke } = setup(t, [
    { kind: "mail", note: "m.md", thread: "t_m", at: 1, priority: "p0" },
    { kind: "doc", note: "qa.md", thread: "lifecycle:qa", lifecycle: { step: "qa", state: "active" }, priority: "p3", at: 2 },
    { kind: "doc", note: "late.md", thread: "lifecycle:code", lifecycle: { step: "code", state: "active" }, priority: "p4", due: past, at: 3 },
  ]);
  await invoke("start");
  assert.deepEqual((await invoke("list")).map((row) => row.note), ["late.md", "qa.md", "m.md"]);
});

test("a blocker is kept on the task's newer version when its helper changed the ask after the claim", async t => {
  // Dev2, 2026-12-17: helpers reply in the thread or edit the row before the orchestrator records the blocker, so the
  // claimed version is stale by then and the blocker was "not saved in Context"; the same rows came back every run.
  const item = { kind: "mail", note: "m.md", thread: "t_x", at: 1, workKey: ["m", "t_x"] };
  const dir = mkdtempSync(join(tmpdir(), "runner-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const kept = [];
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) => {
    const { block, ...rest } = JSON.parse(init.body).params.arguments;
    if (block) {
      const [task] = JSON.parse((await workList("worker", { items: [item], cursor: 5 }, {})).content[0].text).tasks;
      if (task.id !== block.id || task.version !== block.version) {
        return Response.json({ result: { isError: true, content: [{ type: "text", text: "Stale" }] } });
      }
      kept.push(block);
      Object.assign(item, { state: "blocked", blocker: { owner: block.on, doneWhen: null, due: block.until } });
      return Response.json({ result: await workList("worker", { items: [item], cursor: 5 }, { blocked: true }) });
    }
    return Response.json({ result: await workList("worker", { items: [item], cursor: 5 }, rest) });
  });
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [{ claim }] = await invoke("list");
  await invoke("claim", claim);
  item.at = 2; // the helper's own reply moved the ask to a newer version
  const deadline = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}/, "");
  assert.equal(await invoke("blocked", claim, "Owner", "Wait for approval", deadline, "ref"), "blocked");
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, claim.split(":")[0]);
  assert.notEqual(kept[0].version, claim.split(":")[1]);
});

test("a blocker that can't be saved says why, in the gateway's own short words", async t => {
  // Tex Worker, 2026-12-18: three blocks on pair mail never saved, with no reason in the transcript, and the bot parked.
  const item = { kind: "mail", note: "m.md", thread: "t_x", at: 1, workKey: ["m", "t_x"] };
  const dir = mkdtempSync(join(tmpdir(), "runner-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) => {
    const { block, ...rest } = JSON.parse(init.body).params.arguments;
    if (block) return Response.json({ result: { isError: true, content: [{ type: "text", text: "Work list unavailable. The blocker wasn't saved; try again. <x>" }] } });
    return Response.json({ result: await workList("worker", { items: [item], cursor: 5 }, rest) });
  });
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [{ claim }] = await invoke("list");
  await invoke("claim", claim);
  item.at = 2;
  const deadline = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}/, "");
  const answer = await invoke("blocked", claim, "Owner", "Wait for approval", deadline, "ref");
  assert.match(answer, /^blocked \(not saved in Context: .*Work list unavailable.*; then .*Work list unavailable.*; the next run will see it again\)$/);
  assert.doesNotMatch(answer, /[<>]/);
});

test("a blocker goes on the same ask when the helper's reply moved it to a new task id", async t => {
  // Tex Worker, 2026-12-18: the claimed task left the list after the helper's reply, and the same note and thread came
  // back as a new actionable row every run, so the bot parked after three continuations.
  const item = { kind: "mail", note: "m.md", thread: "t_x", at: 1, workKey: ["m", "t_x"] };
  const dir = mkdtempSync(join(tmpdir(), "runner-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const kept = [];
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) => {
    const { block, ...rest } = JSON.parse(init.body).params.arguments;
    if (block) {
      const [task] = JSON.parse((await workList("worker", { items: [item], cursor: 5 }, {})).content[0].text).tasks;
      if (task.id !== block.id || task.version !== block.version) {
        return Response.json({ result: { isError: true, content: [{ type: "text", text: "Stale: that task isn't in your work list at that version." }] } });
      }
      kept.push(block);
      return Response.json({ result: await workList("worker", { items: [item], cursor: 5 }, { blocked: true }) });
    }
    return Response.json({ result: await workList("worker", { items: [item], cursor: 5 }, rest) });
  });
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [{ claim }] = await invoke("list");
  await invoke("claim", claim);
  item.workKey = ["m", "t_x", "reply"]; // a new row for the same note and thread
  const deadline = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}/, "");
  assert.equal(await invoke("blocked", claim, "Owner", "Wait for approval", deadline, "ref"), "blocked");
  assert.equal(kept.length, 1);
  assert.notEqual(kept[0].id, claim.split(":")[0]);
  // A row on another thread of the same note is never taken for it.
  await invoke("start");
  const [{ claim: second }] = await invoke("list");
  await invoke("claim", second);
  Object.assign(item, { thread: "t_other", workKey: ["m", "t_other"] });
  assert.match(await invoke("blocked", second, "Owner", "Wait for approval", deadline, "ref"), /not saved in Context: Stale.*; then Gone from the work list;/);
  assert.equal(kept.length, 1);
});

// SUPA-309: heavy commands take turns through the box's lock (`heavy-lock.sh`), so the cap on code steps (SUPA-241)
// is 3, not 1. HEAVY_LOCK=0 returns to one at a time; INBOX_BUILD_LIMIT overrides either.
function codeRows(t, count) {
  const rows = [
    ...Array.from({ length: count }, (_, i) => ({ kind: "doc", note: "code" + i + ".md", thread: "lifecycle:code", at: i })),
    { kind: "doc", note: "mail.md", thread: "t1", at: 9 },
  ];
  const box = setup(t, rows);
  return { ...box, async claims() {
    await box.invoke("start");
    const list = await box.invoke("list");
    return { code: list.filter(r => /code/.test(r.note)).map(r => r.claim), mail: list.find(r => r.note === "mail.md").claim };
  } };
}
function withEnv(t, values) {
  const old = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

test("two code steps dispatched together both start, up to three at once (SUPA-309)", async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: undefined, HEAVY_LOCK: undefined });
  const { dir, invoke, claims } = codeRows(t, 4);
  const { code: [c1, c2, c3, c4], mail } = await claims();
  assert.deepEqual(await invoke("dispatch", c1, "+", c2), { dispatched: [1, 2] });
  await assert.rejects(invoke("dispatch", c3, "+", c4), /Build limit/);
  await invoke("dispatch", c3, "+", mail);
  await assert.rejects(invoke("dispatch", c4), /Build limit/);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  await invoke("verified", c1, "built and tested");
  await invoke("dispatch", c4);
});

test("with the lock off, code steps go one at a time again (HEAVY_LOCK=0)", async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: undefined, HEAVY_LOCK: "0" });
  const { dir, invoke, claims } = codeRows(t, 2);
  const { code: [c1, c2], mail } = await claims();
  await assert.rejects(invoke("dispatch", c1, "+", c2), /Build limit/);
  await invoke("dispatch", c1, "+", mail);
  await assert.rejects(invoke("dispatch", c2), /Build limit/);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  await invoke("verified", c1, "built and tested");
  await invoke("dispatch", c2);
});

test("INBOX_BUILD_LIMIT overrides the default, lower or higher", async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: "1", HEAVY_LOCK: undefined });
  const low = codeRows(t, 2);
  const { code: [a1, a2] } = await low.claims();
  await assert.rejects(low.invoke("dispatch", a1, "+", a2), /Build limit/);
  process.env.INBOX_BUILD_LIMIT = "5";
  process.env.HEAVY_LOCK = "0";
  const high = codeRows(t, 5);
  const { code } = await high.claims();
  assert.deepEqual(await high.invoke("dispatch", ...code.flatMap((claim, i) => i ? ["+", claim] : [claim])), { dispatched: [1, 2, 3, 4, 5] });
});

test("buildLimit reads the override, then the lock switch", () => {
  assert.equal(buildLimit(undefined, undefined), 3);
  assert.equal(buildLimit(undefined, "1"), 3);
  assert.equal(buildLimit(undefined, "0"), 1);
  assert.equal(buildLimit("2", "0"), 2);
  assert.equal(buildLimit("6", "1"), 6);
  for (const bad of ["0", "7", "x", ""]) assert.equal(buildLimit(bad, "1"), 3);
  assert.match(correctiveHint(Error("Build limit")), /as this box allows at once/);
  assert.doesNotMatch(correctiveHint(Error("Build limit")), /one build at a time/);
});

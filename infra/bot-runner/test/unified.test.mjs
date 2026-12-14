import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { orient, work, refresh } from "../src/work.mjs";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
import { promptOf, runCommand } from "../src/scripts.js";

function setup(t, items) {
  const dir = mkdtempSync(join(tmpdir(), "runner-work-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const call = (fields) =>
    orient("https://test.invalid/mcp", "worker", fields, async (_, init) => {
      const { params } = JSON.parse(init.body);
      assert.equal(params.name, "orient");
      assert.equal(params.arguments.for, "worker");
      assert.equal(params.arguments.work, true);
      const result = await workList("worker", { items, cursor: 5 }, params.arguments);
      return Response.json({ result });
    });
  return {
    dir,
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
    await invoke("blocked", item.claim, "owner approval recorded in thread");
  }
  assert.equal(await invoke("end"), "idle");
  assert.equal(existsSync(join(dir, "continue")), false);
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
  await assert.rejects(work(dir, async () => ({ snapshot: "a", tasks: [], total: 2 }), ["end"]));
  assert.ok(existsSync(join(dir, "inbox", "2.json")));
  assert.ok(existsSync(join(dir, "continue")));
  await assert.rejects(refresh(async () => ({ unchanged: true })));
});

test("fleet orchestrator checks work before and after the model and a wake alone never closes an ask", () => {
  const prompt = promptOf({ bot: "test", botName: "Test", cardPath: "card.md", unified: true });
  assert.match(prompt, /First action: run \/tmp\/run\/work list --limit 6/);
  assert.match(prompt, /work claim/);
  assert.ok(prompt.indexOf("spawn one background helper") < prompt.indexOf("MEMORY.md"));
  assert.match(prompt, /three helpers active/);
  assert.doesNotMatch(prompt, /next-asks/);
  const run = runCommand()[2];
  assert.ok(run.indexOf("work start") < run.indexOf("claude -p"));
  assert.ok(run.indexOf("work end") > run.indexOf("claude -p"));
});

test("a 43-row backlog can be worked six at a time with three live claims", async (t) => {
  const { invoke } = setup(t, Array.from({ length: 43 }, (_, i) => ({ kind: "doc", note: i + ".md", at: i })));
  assert.equal(await invoke("start"), "pending");
  const rows = await invoke("list", "--limit", "6");
  assert.equal(rows.length, 6);
  for (const { claim } of rows.slice(0, 3)) await invoke("claim", claim);
  await assert.rejects(invoke("claim", rows[3].claim), /slots/);
  await invoke("verified", rows[0].claim, "verified build");
  const more = await invoke("refresh", "--limit", "6");
  assert.equal(more.length, 6);
  assert.equal(more[0].claim, rows[3].claim);
  await invoke("claim", more[0].claim);
  assert.equal((await invoke("list")).length, 39);
  await assert.rejects(invoke("list", "--limit", "0"));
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
  await assert.rejects(work(dir, async () => { reads++; throw Error("failure"); }, ["end"]));
  assert.equal(reads, 2);
  assert.ok(existsSync(join(dir, "continue")));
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
  await assert.rejects(invoke("claim", next.claim), /slots/);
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

test("six high-priority reviews cannot hide runnable work, urgent work stays first", async t => {
  const reviews = Array.from({length: 8}, (_,i) => ({kind:"doc", note:i+".md", priority:"p0", lifecycle:{roles:["approve"]}}));
  const actions = Array.from({length: 4}, (_,i) => ({kind:"mail", note:"mail-"+i+".md", at:i+1}));
  const { invoke } = setup(t, [...reviews, ...actions]);
  await invoke("start");
  const list = () => invoke("list", "--limit", "6");
  const first = await list();
  assert.equal(first.filter(t => t.disposition === "actionable").length, 3);
  assert.equal(first[0].remaining, 6);
  assert.equal(new Set(first.map(t => t.claim)).size, 6);
  assert.equal((await invoke("list")).length, 12);
  await invoke("claim", first[3].claim);
  for (const r of reviews.slice(0, 5)) r.urgency = "urgent";
  const next = await invoke("refresh", "--limit", "6");
  assert.ok(next.slice(0,5).every(t => t.urgency === "urgent"));
  assert.equal(next[5].disposition, "actionable");
  assert.ok(next.every(t => t.claim !== first[3].claim));
  assert.equal(next[0].remaining, 5);
  assert.equal((await invoke("list","--limit","1"))[0].urgency, "urgent");
  assert.match(promptOf({bot:"test",unified:true}), /Memory is a lead/);
});

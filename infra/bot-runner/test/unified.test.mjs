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
  assert.match(prompt, /work claim/);
  assert.doesNotMatch(prompt, /next-asks/);
  const run = runCommand()[2];
  assert.ok(run.indexOf("work start") < run.indexOf("claude -p"));
  assert.ok(run.indexOf("work end") > run.indexOf("claude -p"));
});

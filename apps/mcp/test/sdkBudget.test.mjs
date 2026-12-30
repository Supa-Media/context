import { test } from "node:test";
import assert from "node:assert/strict";
import { meteredSql } from "../src/observability/sqlMeter.js";
import { sdkBudget } from "../src/workspaceStore/sdkBudget.js";

function fixture() {
  let time = 100;
  const points = [];
  const meter = meteredSql({ exec: (rowsRead, rowsWritten) => ({ rowsRead, rowsWritten }) });
  const budget = sdkBudget(meter, (point) => points.push(point), () => time);
  return { meter, budget, points, advance: ms => { time += ms; } };
}

test("expensive query exhausts only its own workspace and operation, with refill and no partial answer", () => {
  const { meter, budget, points, advance } = fixture();
  const run = () => budget.query("facts", "mcp", () => {
    meter.sql.exec(100000, 0);
    meter.sql.exec(100000, 0);
    return "page";
  });
  assert.equal(run(), "page");
  assert.deepEqual(run(), { served: true, error: "query_budget_exceeded" });
  assert.equal(points[0].read, 200000);
  assert.equal(points[1].denied, true);
  assert.equal(budget.query("manifest", "app", () => "another"), "another");
  assert.equal(fixture().budget.query("facts", "app", () => "ok"), "ok");
  advance(1000);
  assert.equal(run().error, "query_budget_exceeded");
  advance(59000);
  assert.equal(run(), "page");
  assert.equal(meter.take().read, 400000);
});

test("a write burst cannot start another save, and reads, clock skew and metering failures are independent", async () => {
  const { meter, budget, advance, points } = fixture();
  const save = () => budget.save("app", measure => measure(() => {
    meter.sql.exec(12, 100000);
    return "committed";
  }));
  assert.equal(await save(), "committed");
  advance(-500);
  assert.equal((await save()).error.code, "WRITE_BUDGET_EXCEEDED");
  assert.equal(points[0].written, 100000);
  assert.equal(budget.query("facts", "mcp", () => 42), 42);
  advance(61000);
  assert.equal(await save(), "committed");
  assert.equal(meter.take().written, 200000);
  const broken = sdkBudget(meter, () => { throw Error("analytics down"); });
  assert.equal(await broken.save("mcp", measure => measure(() => "ok")), "ok");
});

test("count many small lookups, isolate a failed transaction and avoid counting another call across awaits", async () => {
  const { budget, meter, points } = fixture();
  const done = budget.save("app", async measure => {
    await Promise.resolve();
    assert.throws(() => measure(() => {
      meter.sql.exec(8, 10);
      throw new Error("rolled back");
    }), /rolled back/);
    return measure(() => meter.sql.exec(3, 1));
  });
  budget.query("facts", "untrusted", () => {
    for (let i = 0; i < 101; i++) meter.sql.exec(1, 0);
  });
  await done;
  assert.equal(points[0].peakRuns, 101);
  assert.deepEqual(points.map(p => [p.surface, p.read, p.written, p.statements]), [["other", 101, 0, 101], ["app", 11, 11, 2]]);
});

test("a loop of cheap requests is bounded even without row counters", () => {
  const { budget } = fixture();
  let calls = 0;
  for (let i = 0; i < 1000; i++) budget.query("facts", "app", () => calls++);
  assert.ok(calls >= 100 && calls < 1000);
});

test("a missing row counter cannot change a committed receipt", async () => {
  const meter = meteredSql({ exec: () => ({ get rowsWritten() { throw Error("unavailable"); } }) });
  const budget = sdkBudget(meter, () => {});
  assert.equal(await budget.save("app", measure => measure(() => {
    meter.sql.exec("write");
    return "saved";
  })), "saved");
});

test("cost points contain only fixed labels, and changing apps cannot reset the shared budget", async () => {
  const { workspaceBudget } = await import("../src/workspaceStore/sdkBudget.js");
  const points = [];
  const meter = meteredSql({ exec: () => ({ rowsRead: 400000, rowsWritten: 0 }) });
  const budget = workspaceBudget(meter, { CALL_COUNTS: { writeDataPoint: p => points.push(p) } }, { id: "opaque" });
  budget.query("facts", "app", repeat => { repeat(); meter.sql.exec("lookup"); }, { app: "bots", where: { name: "private" } });
  budget.query("facts", "mcp", assert.fail, { app: "private", aggregate: { op: "count" } });
  assert.deepEqual(points.map(p => p.blobs), [
    ["sdk", "facts", "app", "admitted", "bots", "query"],
    ["sdk", "facts", "mcp", "denied", "unknown", "aggregate"],
  ]);
  assert.deepEqual(points[0].doubles, [1, 400000, 0, 1, 1, 1]);
});

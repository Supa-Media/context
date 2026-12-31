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

test("mixed reads and mixed writes cannot multiply the workspace allowance", async () => {
  const { meter, budget, advance } = fixture();
  for (const op of ["indexes", "manifest"]) {
    budget.query(op, "app", () => meter.sql.exec(125000, 0));
  }
  assert.equal(budget.query("facts", "mcp", assert.fail).error, "query_budget_exceeded");
  await budget.save("app", measure => measure(() => meter.sql.exec(0, 24000)));
  await budget.save("mcp", measure => measure(() => meter.sql.exec(0, 24000)), "maintenance");
  assert.equal((await budget.save("app", assert.fail, "replace")).error.code, "WRITE_BUDGET_EXCEEDED");
  advance(60000);
  assert.equal(budget.query("facts", "app", () => "ok"), "ok");
});

test("a charged section blocks additional saves even while its owner awaits", async () => {
  const { meter, budget } = fixture();
  await budget.save("app", async measure => {
    measure(() => meter.sql.exec(0, 50000));
    const answer = await budget.save("mcp", assert.fail, "maintenance");
    assert.equal(answer.error.code, "WRITE_BUDGET_EXCEEDED");
  });
});

test("budget pressure survives replacement of the resident workspace without a write per read", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  let writes = 0, time = 100;
  const sql = { exec(query, ...args) {
    if (/^INSERT/.test(query)) writes++;
    const result = db.prepare(query).all(...args);
    return { toArray: () => result };
  }};
  const { budgetPressure } = await import("../src/workspaceStore/budgetPressure.js");
  const make = () => sdkBudget(meteredSql({}), () => {}, () => time, budgetPressure(sql));
  const budget = make();
  for (let n = 0; n < 600; n++) assert.equal(budget.query("facts", "app", () => n), n);
  assert.ok(writes > 0 && writes <= 8, String(writes));
  const blocked = make();
  assert.equal(blocked.query("facts", "mcp", assert.fail).error, "query_budget_exceeded");
  time += 60000;
  assert.equal(make().query("facts", "app", () => 1), 1);
  db.close();
});

test("action admission uses only the host's workspace and fails closed on transport errors", async () => {
  const { admitAppAction } = await import("../src/apps/admission.js");
  const action = { app: "projects", action: "number", permission: "notes.write" };
  const live = facts => ({ objectReading: { home: "object", client: { facts } } });
  for (const facts of [async () => null, async () => ({ served: true, error: "query_budget_exceeded" }),
    async () => { throw new Error("offline"); }]) assert.equal(await admitAppAction(live(facts), action), false);
  let request;
  assert.equal(await admitAppAction(live(async r => { request = r; return { served: true, admitted: true }; }), action), true);
  assert.deepEqual(request, { ask: "appAction", app: "projects", action: "number" });
});

test("atomic sequences preserve legacy high water, isolate keys, and never wrap", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { atomicCounters } = await import("../src/workspaceStore/atomicCounters.js");
  const db = new DatabaseSync(":memory:");
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    return { toArray: () => rows };
  }};
  db.exec("CREATE TABLE ws_project_ids (k TEXT PRIMARY KEY, v INTEGER NOT NULL); INSERT INTO ws_project_ids VALUES ('last', 47)");
  const counters = atomicCounters(sql);
  assert.equal(counters.next("last"), 48);
  assert.equal(counters.next("last", 2), 49);
  assert.equal(counters.next("other", 101), 102);
  assert.equal(counters.claim("last", 52), true);
  assert.equal(counters.claim("last", 52), false);
  assert.equal(atomicCounters(sql).next("last"), 53);
  assert.throws(() => counters.next("last", Number.MAX_SAFE_INTEGER), RangeError);
  assert.throws(() => counters.next("label:test"), TypeError);
  assert.equal(counters.next("last"), 54);
  db.close();
});

test("a host cannot spend action credits on undeclared actions or get a fresh balance via another tool", async () => {
  const { admitAction } = await import("../src/workspaceStore/sdkBudget.js");
  const { budget, points } = fixture();
  const action = name => admitAction(budget, { app: "projects", action: name });
  assert.equal(action("bogus").error, "query_budget_exceeded");
  assert.equal(points.length, 0);
  for (let n = 0; n < 120; n++) assert.equal(action("number").admitted, true);
  assert.equal(action("create").error, "query_budget_exceeded");
  assert.equal(points.at(-1).op, "actionWrite");
  assert.equal(points.at(-1).surface, "mcp");
  assert.equal(action("unreached").admitted, true);
  assert.deepEqual([points.at(-1).op, points.at(-1).surface], ["actionRead", "app"]);
});

test("host conditional note operations keep creation and replacement mutually exclusive", async () => {
  const { conditionalNotes } = await import("../src/apps/atomic.js");
  let changes = 0;
  const store = {
    put(path, text, fields) {
      assert.deepEqual(fields, { onlyIf: { absent: true }, tier: "team" });
      return ++changes;
    },
    async replaceInObject(path, fields) {
      assert.deepEqual(fields, { expectedEtag: "version", text: "after", maintenanceApp: "example" });
      changes++;
      return { served: true, error: { code: "CONFLICT", message: "changed" } };
    },
  };
  assert.throws(() => conditionalNotes(store, { id: "read", permissions: ["notes.read"] }));
  const api = conditionalNotes(store, { id: "example", permissions: ["notes.write"] });
  assert.throws(() => api.replace("note.md", "", "bad"));
  assert.throws(() => api.create("note.md", "bad", "unknown"));
  assert.throws(() => api.create("note.md", "bad", "public"));
  assert.equal(conditionalNotes({ put: (_path, _text, opt) => opt.tier },
    { id: "example", permissions: ["notes.write"] }).create("note.md", "text", "@supa-team"), "@supa-team");
  assert.equal(await api.create("note.md", "before", "team"), 1);
  await assert.rejects(api.replace("note.md", "version", "after"), e => e.code === "CONFLICT");
  assert.equal(changes, 2);
});

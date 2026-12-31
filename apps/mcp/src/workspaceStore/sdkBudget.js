// Workspace-wide admission. Fixed operation classes, no per-user maps.
// One minute of burst capacity. Refill continuously, including after an
// oversize call. Charge completed work to the NEXT admission, never interrupt
// a transaction, turn a successful save into a refusal or return a partial page.
import { MAX_BATCH_WRITES } from "../apps/limits.js";
import { budgetPressure } from "./budgetPressure.js";
import { bundledApps, costLabel } from "../apps/catalog.js";

const limits = {
  reads: { calls: 900, read: 240000, written: 40000, statements: 60000 },
  writes: { calls: 360, read: 150000, written: 45000, statements: 75000 },
  actionRead: { calls: 300, read: 150000, written: 20000, statements: 50000 },
  actionWrite: { calls: 120, read: 100000, written: 30000, statements: 50000 },
  replace: { calls: 240, read: 100000, written: 30000, statements: 50000 },
  indexes: { calls: 600, read: 150000, written: 20000, statements: 50000 },
  maintenance: { calls: 240, read: 100000, written: 30000, statements: 50000 },
  manifest: { calls: 600, read: 150000, written: 5000, statements: 20000 },
  facts: { calls: 600, read: 150000, written: 20000, statements: 20000 },
  properties: { calls: 240, read: 100000, written: 30000, statements: 50000 },
};
const busy = () => ({ served: true, error: "query_budget_exceeded" });
const refused = () => ({
  served: true, writes: [], deletes: [],
  error: { code: "WRITE_BUDGET_EXCEEDED", message: "Workspace edit budget reached. Wait a minute and refresh before editing." },
});

const writes = new Set(["actionWrite", "replace", "properties", "maintenance"]);
const resources = ["read", "written", "statements"];

export function admitAction(budget, { app, action }) {
  const installed = bundledApps.find(entry => entry.manifest.id === app);
  const definition = installed?.manifest.actions.find(entry => entry.id === action);
  if (!budget || !definition) return busy();
  const op = definition.permission === "notes.read" ? "actionRead" : "actionWrite";
  return budget.query(op, definition.mcp ? "mcp" : "app", () => ({ served: true, admitted: true }), { app });
}

export function sdkBudget(meter, record, now = Date.now, pressure) {
  const buckets = new Map();
  let restored;
  function refill(key, time) {
    const capacity = limits[key];
    const bucket = buckets.get(key) ?? { ...capacity, at: time, active: 0 };
    buckets.set(key, bucket);
    const elapsed = Math.max(0, time - bucket.at);
    bucket.at += elapsed;
    for (const [name, max] of Object.entries(capacity)) {
      bucket[name] = Math.min(max, bucket[name] + max * elapsed / 60000);
    }
    return bucket;
  }
  function start(op, label, query) {
    const app = costLabel(query?.app, op === "properties" && label === "app" ? "tables" : "unknown");
    const action = op !== "facts" ? op : query?.aggregate ? "aggregate" : query?.linksTo ? "references"
      : query?.diagnose ? "diagnose" : query?.cursor ? "continue" : "query";
    const surface = label === "app" || label === "mcp" ? label : "other";
    const time = now();
    if (!restored) {
      restored = pressure?.load(limits) ?? {};
      for (const [name, credits] of Object.entries(restored)) {
        if (Object.hasOwn(limits, name) && credits.at + 120000 > time) {
          buckets.set(name, { ...credits, active: 0 });
        }
      }
    }
    const classes = [op, writes.has(op) ? "writes" : "reads"];
    const targets = classes.map(name => refill(name, time));
    const cost = { read: 0, written: 0, statements: 0, peakRuns: 0 };
    let repeated = 0;
    const report = denied => {
      try {
        record({ op, action, surface, app, denied, repeated, ...cost });
      } catch {
        // Analytics must not change a save's receipt.
      }
    };
    // Lifecycle files live outside SQLite. Reserve the entire gateway pass
    // before discovery so a series of small calls cannot evade admission.
    const slots = op === "maintenance" && query?.batch ? MAX_BATCH_WRITES : 1;
    if (targets.some(bucket => bucket.active >= 16 || bucket.calls < slots || resources.some(name => bucket[name] < 1))) {
      report(true);
      return null;
    }
    for (const bucket of targets) {
      bucket.calls -= slots;
      bucket.active++;
    }
    return {
      repeat: () => { repeated = 1; },
      measure(work) {
        const before = { ...cost };
        try {
          return meter.measure(cost, work);
        } finally {
          // Charge each synchronous section immediately, even on rollback.
          // Never interrupt a save that has already been admitted.
          for (const [i, bucket] of targets.entries()) {
            for (const name of resources) {
              bucket[name] = Math.max(1 - limits[classes[i]][name], bucket[name] - (cost[name] - before[name]));
            }
          }
        }
      },
      finish() {
        for (const bucket of targets) bucket.active--;
        try {
          pressure?.save(buckets, limits, now());
        } catch {
          // A failed checkpoint cannot invalidate a committed receipt.
          console.warn("sdk_budget_checkpoint_failed");
        }
        report(false);
      },
    };
  }
  return {
    query(op, surface, run, query) {
      const ticket = start(op, surface, query);
      if (!ticket) return busy();
      try {
        // The query runs its SQL synchronously before awaiting the cursor digest.
        return ticket.measure(() => run(ticket.repeat));
      } finally {
        ticket.finish();
      }
    },
    async save(surface, run, operation = "properties", app) {
      if (!writes.has(operation)) throw new TypeError("Invalid write budget");
      const ticket = start(operation, surface, { app });
      if (!ticket) return refused();
      // Concurrent edits can await independent documents. Attribute only each
      // synchronous transaction and never another save that ran during an await.
      try {
        return await run(ticket.measure);
      } finally {
        ticket.finish();
      }
    },
  };
}

export function workspaceBudget(meter, env, state) {
  return sdkBudget(meter, ({ op, action, surface, app, denied, repeated, read, written, statements, peakRuns }) => {
    env?.CALL_COUNTS?.writeDataPoint({
      indexes: [state.id.toString().slice(0, 96)],
      blobs: ["sdk", op, surface, denied ? "denied" : "admitted", app, action],
      doubles: [1, read, written, statements, peakRuns, repeated],
    });
  }, Date.now, state.storage?.sql ? budgetPressure(meter.sql) : undefined);
}

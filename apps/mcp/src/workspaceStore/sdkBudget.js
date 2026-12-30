// Per resident workspace object. No SQL for admission, no per-user maps.
// One minute of burst capacity. Refill continuously, including after an
// oversize call. Charge completed work to the NEXT admission, never interrupt
// a transaction, turn a successful save into a refusal or return a partial page.
import { PASS_WRITES } from "../projects/pass.js";
import { costLabel } from "../apps/catalog.js";

const limits = {
  projects: { calls: 600, read: 150000, written: 20000, statements: 50000 },
  projectWrites: { calls: 240, read: 100000, written: 30000, statements: 50000 },
  manifest: { calls: 600, read: 150000, written: 5000, statements: 20000 },
  facts: { calls: 600, read: 150000, written: 20000, statements: 20000 },
  properties: { calls: 240, read: 100000, written: 30000, statements: 50000 },
};
const busy = () => ({ served: true, error: "query_budget_exceeded" });
const refused = () => ({
  served: true, writes: [], deletes: [],
  error: { code: "WRITE_BUDGET_EXCEEDED", message: "Workspace edit budget reached. Wait a minute and refresh before editing." },
});

export function sdkBudget(meter, record, now = Date.now) {
  const buckets = new Map();
  function start(op, label, query) {
    const app = costLabel(query?.app, op === "properties" && label === "app" ? "tables" : "unknown");
    const action = op !== "facts" ? op : query?.aggregate ? "aggregate" : query?.linksTo ? "references"
      : query?.diagnose ? "diagnose" : query?.cursor ? "continue" : "query";
    const surface = label === "app" || label === "mcp" ? label : "other";
    const capacity = limits[op];
    const time = now();
    const bucket = buckets.get(op) ?? { ...capacity, at: time, active: 0 };
    buckets.set(op, bucket);
    const elapsed = Math.max(0, time - bucket.at);
    bucket.at += elapsed;
    for (const [name, max] of Object.entries(capacity)) {
      bucket[name] = Math.min(max, bucket[name] + max * elapsed / 60000);
    }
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
    const slots = op === "projectWrites" && query?.lifecyclePass ? PASS_WRITES : 1;
    if (bucket.active >= 16 || bucket.calls < slots || Object.keys(capacity).some(name => bucket[name] < 1)) {
      report(true);
      return null;
    }
    bucket.calls -= slots;
    bucket.active++;
    return {
      repeat: () => { repeated = 1; },
      measure: work => meter.measure(cost, work),
      finish() {
        bucket.active--;
        // Allow a bounded debt. One refilled row must not admit another
        // oversized request a millisecond after an overrun.
        for (const name of ["read", "written", "statements"]) {
          bucket[name] = Math.max(1 - capacity[name], bucket[name] - cost[name]);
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
    async save(surface, run, projectMaintenance = false) {
      const ticket = projectMaintenance
        ? start("projectWrites", surface, { app: "projects" })
        : start("properties", surface);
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
  });
}

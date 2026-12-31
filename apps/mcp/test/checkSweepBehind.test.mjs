// A check-in's lifecycle sweep with flag `mcp.check-sweep-behind` (`src/apps/unreadSheets.js`): the check-in waits
// only `holdMs` for its stale sheets, and the reads still on their way finish behind the answer (`store.defer`), so
// their hand-overs land for the next check-in. Production, run 51387082716 (2026-12-23): the sweep's lookup took p50
// 6.2 s in 21% of orient calls, each of which waited the whole 3 s budget. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { handOverUnread } from "../src/apps/unreadSheets.js";
import { unreadLifecycles } from "../src/projects/rules.js";

const SHEETS = ["projects/a/lifecycle.csv", "projects/b/lifecycle.csv"];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A store whose one lookup takes `lookupMs`, with `defer` when `behind` is given. */
function world({ lookupMs, sweepBehind = false, withDefer = true }) {
  const handed = [];
  const deferred = [];
  const store = {
    orientBatchedReads: true,
    sweepBehind,
    get: async () => null,
    objectBots: {
      lifecycleStale: async () => [...SHEETS],
      lifecycleSaved: async (path, text) => {
        handed.push({ path, text });
        return { watched: true };
      },
    },
    oneRead(outer) {
      const view = Object.create(outer);
      view.prime = async () => sleep(lookupMs);
      view.get = async (path) => ({ etag: `e-${path}`, text: async () => `id,step\n${path}\n` });
      return view;
    },
    ...(withDefer ? { defer: (work) => deferred.push(work) } : {}),
  };
  return { store, handed, deferred };
}

// Sabotage: drop `store.sweepBehind` from the hold in `handOverUnread` → the check-in waits for the slow lookup.
test("with the flag on, a slow sweep holds the check-in only briefly and its hand-overs finish behind the answer", async () => {
  const { store, handed, deferred } = world({ lookupMs: 400, sweepBehind: true });
  const started = Date.now();
  const now = await handOverUnread(store, unreadLifecycles, { holdMs: 30, budgetMs: 3000 });
  const took = Date.now() - started;
  assert.ok(took < 250, `held ${took} ms`);
  assert.equal(now, 0, "nothing handed over yet");
  // Sabotage: skip `behind(finished)` in `sweepTogether` → nothing is deferred and these fail.
  assert.equal(deferred.length, 1, "the rest is kept alive behind the answer");
  await deferred[0];
  assert.deepEqual(handed.map((each) => each.path).sort(), SHEETS);
});

test("with the flag on, a fast sweep is still in this check-in's answer and nothing is deferred", async () => {
  const { store, handed, deferred } = world({ lookupMs: 0, sweepBehind: true });
  assert.equal(await handOverUnread(store, unreadLifecycles, { holdMs: 200 }), 2);
  assert.equal(handed.length, 2);
  assert.equal(deferred.length, 0);
});

test("with the flag off, the check-in waits for the sweep up to the budget, as before", async () => {
  const { store, handed, deferred } = world({ lookupMs: 120, sweepBehind: false });
  assert.equal(await handOverUnread(store, unreadLifecycles, { holdMs: 10, budgetMs: 3000 }), 2);
  assert.equal(handed.length, 2);
  assert.equal(deferred.length, 0);
});

test("without a way to finish behind the answer, the full budget is kept so nothing is dropped", async () => {
  const { store, handed } = world({ lookupMs: 120, sweepBehind: true, withDefer: false });
  assert.equal(await handOverUnread(store, unreadLifecycles, { holdMs: 10, budgetMs: 3000 }), 2);
  assert.equal(handed.length, 2);
});

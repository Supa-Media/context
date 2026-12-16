// SUPA-235 (position memory) against the real store: the acceptance fixture `fixtures/org-core/supa235-handover.json`
// runs here through `orgCoreMemoryAdapter.mjs` (the workspace object's decision ledger, role mail index and the
// position-memory rules), unchanged from the reference model's run in `orgCoreAcceptance.test.mjs`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { runFixture } from "./orgCoreHarness.mjs";
import { createMemoryAdapter } from "./orgCoreMemoryAdapter.mjs";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/org-core/supa235-handover.json", import.meta.url), "utf8"));

test("SUPA-235 position memory: the real store passes supa235-handover on every client", () => {
  assert.deepEqual(runFixture(fixture, createMemoryAdapter()), []);
});

// Sabotage: a search that ignores the acting position shows a two-job bot the other job's lesson.
test("SUPA-235 position memory: the fixture catches a search that leaks across positions on the real store", () => {
  const failures = runFixture(fixture, createMemoryAdapter({ bugs: ["leakAcrossPositions"] }));
  assert.ok(failures.some((f) => /step 2 \(search: the same bot in its other job/.test(f)), failures.join("\n"));
});

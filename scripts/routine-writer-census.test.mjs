/** `routine-writer-census.mjs`: group routines only, the 24 hour window, and only counts leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { count, FIX_LIVE_AT, LIMIT, tableRows } from "./routine-writer-census.mjs";

const HOUR = 60 * 60 * 1000;
const row = (workspaceId, at, lastOutcome) => ({ workspaceId, _creationTime: at, lastOutcome, path: "routines/daily/orbit.md" });

test("counts group routines with no writer, and those first made in the window", () => {
  const workspaces = [{ _id: "shared1", kind: "shared" }, { _id: "own1", kind: "personal" }];
  const routines = [
    row("shared1", FIX_LIVE_AT - HOUR, "writer_unknown"),
    row("shared1", FIX_LIVE_AT + HOUR, "writer_unknown"),
    row("shared1", FIX_LIVE_AT + 2 * HOUR),
    row("shared1", FIX_LIVE_AT + 25 * HOUR, "writer_unknown"),
    row("own1", FIX_LIVE_AT + HOUR, "writer_unknown"),
    row("gone", FIX_LIVE_AT + HOUR, "writer_unknown"),
  ];
  const answer = count(routines, workspaces, FIX_LIVE_AT + 30 * HOUR);
  assert.deepEqual(answer, { windowOver: true, groupRoutines: 4, unknown: 3, createdInWindow: 2, unknownCreatedInWindow: 1 });
  assert.ok(!/shared1|orbit/.test(JSON.stringify(answer)));
});

test("a failed or cut-short read is refused without the CLI's words", () => {
  assert.throws(() => tableRows("routines", () => { throw new Error("secret row value"); }), { message: "reading routines failed" });
  assert.throws(() => tableRows("routines", () => "{}\n".repeat(LIMIT)), /more rows/);
  assert.deepEqual(tableRows("routines", () => 'note\n{"a":1}\n'), [{ a: 1 }]);
});

/**
 * Tex's tool calls in the Context usage source (`src/data/sync/usageToolCalls.js`): the Tool failures area's live
 * reading. The parity of its formula with `tex_dev tool_stats` is held in `apps/convex/__tests__/texToolCallRows.test.ts`.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `toolDayRows` writing the oldest day (which may have begun before the rows): "Tex's tool calls fill ..." fails.
 * 2. `toolsSinceOf` reading a day and two hours on every run instead of from the newest row: the same test fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip } from "./dataSyncWorld.mjs";
import { DAY, EXPORT, usageWorld } from "./dataSyncUsageWorld.mjs";

test("Tex's tool calls fill tex-tool-calls.csv, read from two hours before its newest row; whole days go in the daily snapshot", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body.last));
  // An empty sheet reads a day and two hours: the 24-hour metric is whole from the first run.
  assert.equal(w.toolReads[0], NOW - DAY - 2 * 3_600_000);
  const calls = await w.usage.sheet("toolCalls");
  assert.deepEqual(calls.columns.map((column) => column.name), ["id", "at", "tool", "allowed", "failed", "staging"]);
  assert.deepEqual(calls.rows.map((row) => [row.id, row.tool, row.allowed, row.failed]), [["turnA:1", "write", "1", "0"], ["failB", "fetch", "-1", "0"], ["failC", "browse", "0", "1"]], "a row whose tool is not a name is not written");
  assert.equal(calls.rows[0].at, new Date(NOW - 50_000).toISOString(), "to the millisecond");
  // Only today so far: nothing whole to snapshot.
  assert.deepEqual((await w.usage.sheet("toolDays")).rows, []);

  // Two days on, a run reads from two hours before the newest row it holds (failC; the unwritten row doesn't count).
  exported.toolCalls = [
    { id: "turnD:0", at: NOW + DAY, tool: "write", allowed: 1, failed: 0 },
    // Staging Tex's test persona: counted in the whole and kept apart beside it.
    { id: "turnD:1", at: NOW + DAY + 1000, tool: "browse", allowed: 1, failed: 0, staging: 1 },
    { id: "failE", at: NOW + DAY + 2000, tool: "browse", allowed: 0, failed: 1, staging: 1 },
    { id: "turnF:0", at: NOW + 2 * DAY - 1000, tool: "write", allowed: 1, failed: 0 },
  ];
  w.clock.now = NOW + 2 * DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal(w.toolReads.at(-1), NOW - 48_000 - 2 * 3_600_000);
  // The first day may have begun before the rows and today isn't over: only the whole day between is written.
  assert.deepEqual((await w.usage.sheet("toolDays")).rows.map((row) => ({ ...row })), [{ day: "2026-11-26", allowed_calls: "2", allowed_failed: "1", failure_rate: "0.5", staging_allowed_calls: "1", staging_allowed_failed: "1", production_failure_rate: "0" }]);
  assert.deepEqual((await w.usage.sheet("toolCalls")).rows.filter((row) => row.staging === "1").map((row) => row.id), ["turnD:1", "failE"]);
  assert.equal((await w.usage.sheet("toolCalls")).rows.length, 7);
});

test("a deployment without the tool sheets never asks for Tex's tool calls, and says the sheets are missing", { skip }, async () => {
  const w = await usageWorld({ without: ["toolCalls", "toolDays"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "partial", JSON.stringify(armed.body.last));
  assert.equal(w.toolReads[0], undefined);
  assert.match(armed.body.last.said, /tex-tool-calls\.csv is missing, so Tex's tool calls weren't written\./);
});

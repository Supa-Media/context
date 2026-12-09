import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { toolStatsReport } from "../functions/lib/adminFns/texToolStats";
import { toolCallRowsOf } from "../functions/lib/adminFns/texToolCallRows";
import type { UsageExport } from "../functions/usagePeople";
import { createUser, createWorkspace, seedGrant, setupTest } from "./fixtures.helpers";
// The gateway's own code, as its hourly run writes the sheet and the Areas page reads the metric.
// @ts-expect-error a plain JS module of the gateway's, no types
import { TOOL_SHEETS, toolCallRows } from "../../mcp/src/data/sync/usageToolCalls.js";
// @ts-expect-error a plain JS module of the gateway's, no types
import { evaluate } from "../../mcp/src/data/formula/index.js";

/**
 * THE TOOL FAILURES AREA'S LIVE READING MATCHES TEX_DEV TOOL_STATS (Tex Worker's third ask, @supa t_15bm): the rows
 * the usage export hands the gateway (`texToolCallRows.ts`), written as the gateway writes `tex-tool-calls.csv` and
 * read by the metric's own formula over `1 days`, give the same allowed calls and allowed failures as
 * `toolStatsReport(ctx, 1, now)`, for the same window.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record
 *
 *  1. `toolCallRowsOf` counting a held call. → "the area's number is tool_stats days 1's" fails (allowed calls 5 vs 4).
 *  2. `toolCallRowsOf` giving a not-held refusal `allowed` 0 (only not-this-turn taken off). → the same test fails.
 *  3. `exportRows` ignoring `toolsSince` (no rows asked for). → "the export carries the rows only when asked" fails.
 */

const RATE = "sum(usage/tex-tool-calls.failed) / sum(usage/tex-tool-calls.allowed)";
const COUNT = "sum(usage/tex-tool-calls.allowed)";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function seed(now: number) {
  const t = setupTest();
  const ada = await createUser(t, "ada@example.invalid");
  const ws = await createWorkspace(t, ada, "ada", { kind: "personal" });
  const grant = await seedGrant(t, ws, ada, "context_texts", "hash-ada-rows");
  const turn = (at: number, trace: Array<{ kind: "tool" | "model"; tool?: string; six?: string; held?: boolean; ok: boolean }>) => ({
    workspaceId: ws,
    grantId: grant,
    client: "texts" as const,
    provider: "builtin",
    model: "@cf/fake/model",
    outcome: "answered" as const,
    at,
    ms: 1_000,
    modelMs: 800,
    toolMs: 200,
    rounds: 2,
    inputTokens: 100,
    outputTokens: 10,
    kind: "one" as const,
    trace: trace.map((entry) => ({ ...entry, ms: 10 })),
  });
  await t.run(async (ctx) => {
    // Inside the 24 hours: six calls (a held one left out), one under an older name.
    await ctx.db.insert("agentTurns", turn(now - 2 * HOUR, [{ kind: "model", ok: true }, { kind: "tool", tool: "fetch", ok: true }, { kind: "tool", tool: "browse", ok: false }, { kind: "tool", tool: "send", held: true, ok: true }]));
    await ctx.db.insert("agentTurns", turn(now - 20 * HOUR, [{ kind: "tool", tool: "write_note", six: "write", ok: true }, { kind: "tool", tool: "fetch", ok: false }, { kind: "tool", tool: "orient", ok: false }, { kind: "tool", tool: "draw_visual", ok: false }]));
    // Outside it: 26 hours back.
    await ctx.db.insert("agentTurns", turn(now - 26 * HOUR, [{ kind: "tool", tool: "browse", ok: false }, { kind: "tool", tool: "fetch", ok: true }]));
    const failure = (at: number, tool: string, cause: string, why: string) => ctx.db.insert("mcpToolFailures", { at, day: "2026-12-08", kind: "one", tool, cause, why });
    await failure(now - 2 * HOUR, "browse", "refused", "No element <ref>.");
    await failure(now - 20 * HOUR, "fetch", "refused", "fetch of <path> isn't available on this turn (no reader for that id).");
    await failure(now - 20 * HOUR, "orient", "not_offered", "That is not something you were given.");
    await failure(now - 20 * HOUR, "draw_visual", "refused", "Words outside <text>.");
    await failure(now - 26 * HOUR, "browse", "timed_out", "That call took too long and was stopped.");
  });
  return t;
}

/** The metric over these export rows, as the gateway writes them and the engine reads them. */
function metric(formula: string, rows: unknown[], now: number) {
  const sheet = { columns: TOOL_SHEETS.toolCalls.columns, rows: toolCallRows(rows) };
  return evaluate(formula, { every: "1 days", now, rowsOf: (source: string, dataset: string) => (`${source}/${dataset}`.toLowerCase() === "usage/tex-tool-calls" ? sheet : null) });
}

describe("the Tool failures area's live reading", () => {
  test("the area's number is tool_stats days 1's, from the same turns and failures, for the same window", async () => {
    const now = Date.now();
    const t = await seed(now);
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: now - 2 * DAY, toolsSince: now - 2 * DAY, at: now });
    const stats = await t.run(async (ctx) => await toolStatsReport(ctx, 1, now));
    expect(stats.failureSplit).toEqual({ total: 4, notThisTurn: 1, notHeld: 1, allowedFailed: 2, allowedCalls: 4 });

    const count = metric(COUNT, exported.toolCalls ?? [], now);
    const rate = metric(RATE, exported.toolCalls ?? [], now);
    expect(count).toMatchObject({ status: "ok", value: stats.failureSplit!.allowedCalls });
    expect(rate).toMatchObject({ status: "ok", value: stats.failureSplit!.allowedFailed / stats.failureSplit!.allowedCalls });
  });

  test("the export carries the rows only when asked, and reads only from toolsSince", async () => {
    const now = Date.now();
    const t = await seed(now);
    const plain: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: now - 2 * DAY, at: now });
    expect(plain.toolCalls).toBeUndefined();
    const recent: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: now - 2 * DAY, toolsSince: now - 3 * HOUR, at: now });
    expect(recent.toolCalls?.map((row) => `${row.tool} ${row.allowed} ${row.failed}`).sort()).toEqual(["browse 0 1", "browse 1 0", "fetch 1 0"]);
  });

  test("a call is allowed 1, a refusal tool_stats takes off is -1, any other failure is a failure", () => {
    const rows = toolCallRowsOf(
      [{ _id: "t1", at: 5, trace: [{ kind: "tool", tool: "write_note", six: "write" }, { kind: "model" }, { kind: "tool", tool: "send", held: true }] }],
      [
        { _id: "f1", at: 6, tool: "orient", cause: "not_this_turn", why: "x" },
        { _id: "f2", at: 7, tool: "write", cause: "no_such_action", why: "x" },
        { _id: "f3", at: 8, tool: "fetch", cause: "refused", why: "fetch isn't on this turn (y)." },
        { _id: "f4", at: 9, tool: "browse", cause: "refused", why: "No element." },
      ],
    );
    expect(rows).toEqual([
      { id: "t1:0", at: 5, tool: "write", allowed: 1, failed: 0 },
      { id: "f1", at: 6, tool: "orient", allowed: -1, failed: 0 },
      { id: "f2", at: 7, tool: "write", allowed: -1, failed: 0 },
      { id: "f3", at: 8, tool: "fetch", allowed: -1, failed: 0 },
      { id: "f4", at: 9, tool: "browse", allowed: 0, failed: 1 },
    ]);
  });
});

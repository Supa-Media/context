/**
 * FOLDING A FINISHED DAY — `functions/usageFold.ts`.
 *
 * `usageDaily` counters are split over up to `USAGE_SHARDS` rows while a day is
 * written. The fold puts a past day back to one row per key, so the admin
 * reports read no more rows than before the split. What must hold: totals never
 * change, today is never touched, a legacy shard 0 row is added to rather than
 * duplicated, and a backlog bigger than one pass finishes.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted; counts are across this file.
 *
 *   fold reads `lte("day", today)` instead of `lt`                    1
 *   shard row deleted without adding its count to shard 0             3
 *   full pass does not schedule the next one                          1
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { FOLD_BATCH } from "../functions/usageFold";
import { dayKey } from "../functions/lib/usage";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-06T15:00:00Z");
const TODAY = dayKey(NOW);
const YESTERDAY = dayKey(NOW - DAY);

async function rows(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query("usageDaily").collect());
}

function totals(all: Awaited<ReturnType<typeof rows>>) {
  const sum = new Map<string, number>();
  for (const row of all) {
    const key = `${row.day}|${row.metric}|${row.workspaceId ?? ""}`;
    sum.set(key, (sum.get(key) ?? 0) + row.count);
  }
  return sum;
}

async function workspace(t: TestConvex, slug: string) {
  const owner = await createUser(t, `${slug}-owner@example.com`);
  return await createWorkspace(t, owner, slug);
}

/** Write split rows directly: the random shard pick is `usage.test.ts`'s concern. */
async function seed(
  t: TestConvex,
  entries: { day: string; metric: string; workspaceId?: Awaited<ReturnType<typeof workspace>>; shard?: number; count: number }[],
) {
  await t.run(async (ctx) => {
    for (const e of entries) {
      await ctx.db.insert("usageDaily", {
        day: e.day,
        metric: e.metric,
        ...(e.workspaceId === undefined ? {} : { workspaceId: e.workspaceId }),
        ...(e.shard === undefined ? {} : { shard: e.shard }),
        count: e.count,
        updatedAt: NOW - DAY,
      });
    }
  });
}

describe("folding past usage shards", () => {
  test("a past day becomes one row per key with the same totals", async () => {
    const t = setupTest();
    const ws = await workspace(t, "alfa");
    await seed(t, [
      { day: YESTERDAY, metric: "mcp.tool_call", workspaceId: ws, count: 4 },
      { day: YESTERDAY, metric: "mcp.tool_call", workspaceId: ws, shard: 3, count: 5 },
      { day: YESTERDAY, metric: "mcp.tool_call", workspaceId: ws, shard: 7, count: 6 },
      { day: YESTERDAY, metric: "web.visit", shard: 2, count: 9 },
      { day: YESTERDAY, metric: "web.visit", shard: 5, count: 1 },
    ]);
    const before = totals(await rows(t));

    const result = await t.mutation(internal.functions.usageFold.foldPastShards, { at: NOW });

    const after = await rows(t);
    expect(result.folded).toBe(4);
    expect(totals(after)).toEqual(before);
    expect(after).toHaveLength(2);
    expect(after.every((row) => row.shard === undefined)).toBe(true);
    expect(after.find((row) => row.metric === "mcp.tool_call")?.count).toBe(15);
    expect(after.find((row) => row.metric === "web.visit")?.count).toBe(10);
  });

  test("today stays split: live writers keep their shards", async () => {
    const t = setupTest();
    const ws = await workspace(t, "bravo");
    await seed(t, [
      { day: TODAY, metric: "mcp.tool_call", workspaceId: ws, shard: 1, count: 2 },
      { day: TODAY, metric: "mcp.tool_call", workspaceId: ws, shard: 6, count: 3 },
    ]);

    const result = await t.mutation(internal.functions.usageFold.foldPastShards, { at: NOW });

    expect(result.folded).toBe(0);
    expect((await rows(t)).map((row) => row.shard).sort()).toEqual([1, 6]);
  });

  test("keys stay apart: workspaces and metrics are not merged into each other", async () => {
    const t = setupTest();
    const a = await workspace(t, "charlie");
    const b = await workspace(t, "delta");
    await seed(t, [
      { day: YESTERDAY, metric: "mcp.tool_call", workspaceId: a, shard: 1, count: 1 },
      { day: YESTERDAY, metric: "mcp.tool_call", workspaceId: b, shard: 1, count: 2 },
      { day: YESTERDAY, metric: "note.write", workspaceId: a, shard: 1, count: 3 },
      { day: dayKey(NOW - 2 * DAY), metric: "mcp.tool_call", workspaceId: a, shard: 1, count: 4 },
    ]);
    const before = totals(await rows(t));

    await t.mutation(internal.functions.usageFold.foldPastShards, { at: NOW });

    const after = await rows(t);
    expect(after).toHaveLength(4);
    expect(totals(after)).toEqual(before);
  });

  test("a backlog larger than one pass finishes through the scheduler", async () => {
    const t = setupTest();
    const ws = await workspace(t, "echo");
    const days = Array.from({ length: FOLD_BATCH + 20 }, (_, i) => dayKey(NOW - (i + 1) * DAY));
    await seed(
      t,
      days.map((day) => ({ day, metric: "mcp.tool_call", workspaceId: ws, shard: 4, count: 1 })),
    );

    const first = await t.mutation(internal.functions.usageFold.foldPastShards, { at: NOW });
    expect(first.folded).toBe(FOLD_BATCH);
    await t.finishAllScheduledFunctions(() => {});

    const after = await rows(t);
    expect(after).toHaveLength(days.length);
    expect(after.every((row) => row.shard === undefined && row.count === 1)).toBe(true);
  });
});

/**
 * The handler for `admin.usageReport`, and the validators and helpers it
 * shares with `census.ts`.
 *
 * Split out of `functions/admin.ts` — see that file's header for the
 * credential-boundary rule this whole module exists under, and see
 * `usageReport`'s own doc comment there for why the totals are floors.
 */

import { v } from "convex/values";
import type { QueryCtx } from "../../../_generated/server";
import { clampReportDays, dayKey, dayRange, USAGE_METRICS } from "../usage";
import { staffUserIds } from "../staffAccounts";
import { premiumFeaturesOn } from "../premium";
import { testUserIds, workspacesMadeBy } from "../testAccounts";
import type { UsageCounts } from "./usageCounts";

/**
 * How many rows a total may read before it becomes a floor.
 *
 * One page, sized so the common case is an exact number and the uncommon one
 * is a legible "10,000+" rather than a failed query.
 */
export const COUNT_CEILING = 10_000;

/**
 * The wire form of `CountedTotal`. See `structure.test.ts`: a public function
 * with no `returns:` hands the credential guard a schema of `"null"`, which it
 * reads and passes whatever the function actually returns.
 */
export const countedTotalValidator = v.object({
  count: v.number(),
  isFloor: v.boolean(),
});

export interface CountedTotal {
  count: number;
  /** `true` when the ceiling was reached, so `count` is a floor. */
  isFloor: boolean;
}

export async function countUpTo(
  ctx: { db: { query: (table: "workspaces" | "users") => { take: (n: number) => Promise<unknown[]> } } },
  table: "workspaces" | "users",
): Promise<CountedTotal> {
  // One more than the ceiling, so "exactly at the ceiling" and "more than the
  // ceiling" are distinguishable — reading exactly `COUNT_CEILING` rows and
  // reporting a floor would understate a number that happened to be exact.
  const rows = await ctx.db.query(table).take(COUNT_CEILING + 1);
  return rows.length > COUNT_CEILING
    ? { count: COUNT_CEILING, isFloor: true }
    : { count: rows.length, isFloor: false };
}

/** A total less the left-out rows in it; a floor stays a floor. */
function without(total: CountedTotal, leftOut: number): CountedTotal {
  return total.isFloor ? total : { count: Math.max(0, total.count - leftOut), isFloor: false };
}

export interface MetricSeries {
  metric: string;
  /** One entry per day in the requested window, oldest first, zeroes included. */
  points: { day: string; count: number }[];
  total: number;
}

/** The report's own, from Convex: the counters kept as rows before 2027-01-02, and who the later ones leave out. */
export interface UsageOnRecord {
  days: number;
  window: string[];
  counts: { metric: string; day: string; count: number }[];
  active: { day: string; workspaces: string[] }[];
  /** Test users' workspaces (and staff's, for Growth): in no figure. */
  leftOut: string[];
  /** Premium workspaces, the only ones in the totals by client family. */
  paying: string[];
  totals: { workspaces: CountedTotal; users: CountedTotal };
}

/** Plans one report reads to find the paying ones. */
const PLAN_SCAN = 8_000;

export async function usageOnRecord(ctx: QueryCtx, args: { days?: number; leaveOutStaff?: boolean }): Promise<UsageOnRecord> {
  const days = clampReportDays(args.days);
  const window = dayRange(dayKey(Date.now()), days);
  // Test users (`lib/testAccounts.ts`) and the workspaces they made are left out of every figure here;
  // for the Growth page (`leaveOutStaff`), so are staff and synthetic accounts, which `staffUserIds` lists with them.
  // A workspace deleted since has nobody left to judge, so its days stay counted until they leave the window.
  const leftOut = args.leaveOutStaff === true ? await staffUserIds(ctx) : await testUserIds(ctx);
  const leftOutWorkspaces = await workspacesMadeBy(ctx, leftOut);

  const counts: UsageOnRecord["counts"] = [];
  for (const metric of USAGE_METRICS) {
    const byDay = new Map<string, number>();
    // Ranged on `by_metric_day` so the read is bounded by the window rather
    // than by how long the platform has been running. Every row is added: one
    // (day, workspace) counter may be split over several rows.
    const rows = await ctx.db
      .query("usageDaily")
      .withIndex("by_metric_day", (q) =>
        q.eq("metric", metric).gte("day", window[0]).lte("day", window[window.length - 1]),
      )
      .collect();
    for (const row of rows) {
      if (row.workspaceId !== undefined && leftOutWorkspaces.has(row.workspaceId)) continue;
      byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.count);
    }
    for (const [day, count] of byDay) counts.push({ metric, day, count });
  }

  const active: UsageOnRecord["active"] = [];
  for (const day of window) {
    const rows = await ctx.db
      .query("usageActiveDaily")
      .withIndex("by_day", (q) => q.eq("day", day))
      .collect();
    const workspaces = [...new Set(rows.map((row) => row.workspaceId).filter((id) => !leftOutWorkspaces.has(id)))];
    if (workspaces.length > 0) active.push({ day, workspaces });
  }

  const plans = await ctx.db.query("workspacePlans").take(PLAN_SCAN);
  return {
    days,
    window,
    counts,
    active,
    leftOut: [...leftOutWorkspaces],
    paying: plans.filter((plan) => premiumFeaturesOn(plan.status)).map((plan) => plan.workspaceId),
    // Totals that are facts about now rather than about the window.
    //
    // **Floors, not totals, and bounded reads.** `collect()` here was a full
    // table scan per page load: correct at today's size, and at a hundred
    // thousand accounts it is the admin page failing on Convex's per-query
    // document limit — the one screen whose job is to tell you the product
    // is growing, breaking because it did. There is no count API, so this
    // takes one page and says honestly when it filled it, which is the same
    // floor language `noteCount` and the census already use.
    totals: {
      workspaces: without(await countUpTo(ctx, "workspaces"), leftOutWorkspaces.size),
      users: without(await countUpTo(ctx, "users"), leftOut.size),
    },
  };
}

/**
 * Daily counters across the requested window: the rows from before 2027-01-02 and the gateway's points since, added.
 *
 * Zero-filled: a day with nothing reads `0` rather than being absent, because
 * a trend line with holes in it is read as missing data and a zero is a fact.
 *
 * Active contexts are a cardinality, not a sum: counted per day over distinct
 * workspaces, and again over the whole window, because "active today" and
 * "active this month" are different questions and neither is derivable from
 * the other. The one day both sources hold takes the larger of the two.
 */
export function usageReportOf(held: UsageOnRecord, since: UsageCounts | null) {
  const { days, window, totals } = held;
  const counted = new Map<string, number>();
  for (const { metric, day, count } of [...held.counts, ...(since?.counts ?? [])]) {
    counted.set(`${metric} ${day}`, (counted.get(`${metric} ${day}`) ?? 0) + count);
  }
  const series: MetricSeries[] = USAGE_METRICS.map((metric) => {
    const points = window.map((day) => ({ day, count: counted.get(`${metric} ${day}`) ?? 0 }));
    return { metric, points, total: points.reduce((sum, point) => sum + point.count, 0) };
  });
  const before = new Map(held.active.map(({ day, workspaces }) => [day, workspaces.length]));
  const after = new Map((since?.active ?? []).map(({ day, count }) => [day, count]));
  return {
    days,
    window,
    series,
    activeContexts: {
      points: window.map((day) => ({ day, count: Math.max(before.get(day) ?? 0, after.get(day) ?? 0) })),
      distinctInWindow: new Set([...held.active.flatMap(({ workspaces }) => workspaces), ...(since?.workspaces ?? [])]).size,
    },
    totals,
  };
}

/** What `usageReport` (`functions/admin.ts`) returns. */
export const usageReportValidator = v.object({
  days: v.number(),
  window: v.array(v.string()),
  series: v.array(
    v.object({
      metric: v.string(),
      points: v.array(v.object({ day: v.string(), count: v.number() })),
      total: v.number(),
    }),
  ),
  activeContexts: v.object({
    points: v.array(v.object({ day: v.string(), count: v.number() })),
    distinctInWindow: v.number(),
  }),
  totals: v.object({
    workspaces: countedTotalValidator,
    users: countedTotalValidator,
  }),
});

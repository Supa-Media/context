/**
 * TEX'S TOOL CALLS AS ROWS, for the Context usage source's `tex-tool-calls.csv` (Seyi, 2026-12-08, on the Tool
 * failures area: "wire up the metric to have a realtime data source and not rely on you doing a routine"; shape
 * agreed with Tex Worker, its owner, in @supa t_15bm). The area's number is `allowedFailed / allowedCalls` from
 * `tex_dev tool_stats { days: 1 }` (`texToolStats.ts`), so the rows are counted from the same two tables by the same
 * rules, one row per counted thing, and any window's sums give tool_stats' own figures for that window:
 *
 *  - one row per tool call a turn logged (`agentTurns` trace, a held call left out, as tool_stats leaves it out):
 *    `allowed` 1, `failed` 0;
 *  - one row per failure (`mcpToolFailures`): a refusal tool_stats takes off the allowed calls (not this turn, not
 *    held) is `allowed` -1, `failed` 0; any other failure is `allowed` 0, `failed` 1.
 *
 * So over any window, `sum(allowed)` is tool_stats' `allowedCalls` (calls less the two refusals) and `sum(failed)` its
 * `allowedFailed`. Each row is dated by its own record's `at`, as tool_stats reads each table by its own `at`.
 * Names and numbers only: a tool's name from Tex's fixed list, never an argument, a reason or who called it.
 *
 * `staging` is 1 on a row from staging Tex's test persona (a turn under one of its grants, a failure marked when it
 * was recorded), 0 on anyone else's, so the sheet can show staging apart (Tex Worker, 2026-12-09, `texToolStats.ts`).
 */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { isNotThisTurn, stagingGrantIdsOf } from "./texToolStats";

/** One read's most turns and failures: an hourly run reads a few hours, a first run a day. */
export const MAX_TOOL_TURNS_READ = 2_500;
export const MAX_TOOL_FAILURES_READ = 5_000;

const NOT_HELD = new Set(["not_offered", "no_such_action"]);

export type ToolCallRow = { id: string; at: number; tool: string; allowed: 1 | 0 | -1; failed: 1 | 0; staging: 1 | 0 };

type TurnLike = { _id: string; at: number; staging?: boolean; trace: Array<{ kind: string; tool?: string; six?: string; held?: boolean }> };
type FailureLike = { _id: string; at: number; tool: string; cause: string; why: string; staging?: boolean };

/** The rows for these turns and failures, oldest first. Pure: the test holds it to `toolStatsReport`. */
export function toolCallRowsOf(turns: TurnLike[], failures: FailureLike[]): ToolCallRow[] {
  const rows: ToolCallRow[] = [];
  for (const turn of turns) {
    turn.trace.forEach((entry, index) => {
      if (entry.kind !== "tool" || entry.tool === undefined || entry.held === true) return;
      rows.push({ id: `${turn._id}:${index}`, at: turn.at, tool: entry.six ?? entry.tool, allowed: 1, failed: 0, staging: turn.staging === true ? 1 : 0 });
    });
  }
  for (const failure of failures) {
    const refused = isNotThisTurn(failure) || NOT_HELD.has(failure.cause);
    rows.push({ id: String(failure._id), at: failure.at, tool: failure.tool, allowed: refused ? -1 : 0, failed: refused ? 0 : 1, staging: failure.staging === true ? 1 : 0 });
  }
  return rows.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/**
 * The rows with `since < at <= now`, read oldest first so a read that stops at its limit is continued by the next
 * one (which starts from the newest row the sheet holds). When either table stops at its limit, rows after the
 * earlier of the two stopping points are left for the next read, so no stretch is written with half its records.
 */
export async function toolCallRowsSince(ctx: QueryCtx, since: number, now: number): Promise<{ rows: ToolCallRow[]; cut: boolean }> {
  const turns = await ctx.db
    .query("agentTurns")
    .withIndex("by_at", (q) => q.gt("at", since).lte("at", now))
    .order("asc")
    .take(MAX_TOOL_TURNS_READ + 1);
  const failures = await ctx.db
    .query("mcpToolFailures")
    .withIndex("by_at", (q) => q.gt("at", since).lte("at", now))
    .order("asc")
    .take(MAX_TOOL_FAILURES_READ + 1);
  let upTo = now;
  if (turns.length > MAX_TOOL_TURNS_READ) upTo = Math.min(upTo, turns[MAX_TOOL_TURNS_READ - 1].at);
  if (failures.length > MAX_TOOL_FAILURES_READ) upTo = Math.min(upTo, failures[MAX_TOOL_FAILURES_READ - 1].at);
  const cut = upTo < now;
  const stagingGrants = await stagingGrantIdsOf(ctx, process.env);
  const keptTurns = turns.slice(0, MAX_TOOL_TURNS_READ).filter((turn) => turn.at <= upTo);
  const keptFailures = failures.slice(0, MAX_TOOL_FAILURES_READ).filter((failure) => failure.at <= upTo);
  return {
    rows: toolCallRowsOf(
      keptTurns.map((turn) => ({ _id: turn._id as Id<"agentTurns"> as string, at: turn.at, staging: stagingGrants.has(String(turn.grantId)), trace: turn.trace })),
      keptFailures.map((failure) => ({ _id: failure._id as string, at: failure.at, tool: failure.tool, cause: failure.cause, why: failure.why, staging: failure.staging === true })),
    ),
    cut,
  };
}

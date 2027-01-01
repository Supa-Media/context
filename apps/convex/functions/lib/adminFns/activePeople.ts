/**
 * Who was active, for the staff console's Active people page (Sayo through Billy, 2026-12-08, SUPA-188: "in the admin
 * console see those who have been active and we can specify time ranges. it should have the option to remove staff
 * from the count as well").
 *
 * Active means what the scorecard's Active humans means (`data/metrics/active-humans.md` in @supa, built by the usage
 * run, `apps/mcp/src/data/sync/runUsage.js`): on a UTC day the person texted Tex themselves (a 1:1 turn in their
 * personal workspace, or their own text in a group chat, both `agentTurnMarks`) or saved a note in the app. The usage
 * sheet reads the app saves from `usagePeopleDaily`, whose ids the control plane can't turn back into accounts, so this page reads the same saves
 * from the gateway's `person-note` points made by the app (`apps/mcp/src/observability/callCounts.js`): the same
 * `create_note`/`update_note` by the app's own client, by account id. Test accounts are left out, as the sheet leaves
 * them out; staff, test and synthetic accounts (`lib/staffAccounts.ts`) are marked, so leaving them out gives Active
 * humans (non-staff) for the same days.
 *
 * Handles, days and counts only: never a word, a path or a note's name, like the rest of the console.
 */

import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { dayKey } from "../usage";
import { staffUserIds } from "../staffAccounts";
import { testUserIds } from "../testAccounts";
import { usernameOf } from "./people";
import { datasets, sql, type Fetcher, type Row, type TexStatsEnv } from "./texStats";

const DAY_MS = 86_400_000;
/** Texts are kept 30 days (`agentTurnMarks`), so a range reaches back at most this far. */
export const ACTIVE_MAX_DAYS = 30;
/** Turn marks one read takes; past it the answer says `truncated`. */
export const ACTIVE_TURN_SCAN = 8_000;
/** App-save days one answer passes on; past it the answer says `truncated`. */
export const ACTIVE_WRITER_CAP = 5_000;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC days a window of `window` days covers, ending today: at most `ACTIVE_MAX_DAYS`. */
export function activeRange(window: number, now: number): { from: string; to: string; days: number } {
  const days = Math.min(ACTIVE_MAX_DAYS, Math.max(1, Math.floor(Number.isFinite(window) ? window : 7)));
  return { from: dayKey(now - (days - 1) * DAY_MS), to: dayKey(now), days };
}

/** The SQL asked of Analytics Engine: fixed names and a number only. Exported for the test. */
export function activeWritersQuery(dataset: string, since: number): string {
  return `SELECT index1 AS user, toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, max(timestamp) AS last, sum(_sample_interval * double1) AS n FROM ${dataset} WHERE timestamp >= toDateTime(${Math.floor(since / 1000)}) AND blob1 = 'person-note' AND blob3 = 'app' GROUP BY user, day LIMIT 50000 FORMAT JSON`;
}

/** An account-day with a save in it, and when the last one was. */
export type Writer = { userId: string; day: string; at: number };

/** Each account-day with a note saved in the app since `from`, or why they could not be read. */
export async function activeWriters(env: TexStatsEnv, from: string, fetchImpl: Fetcher = globalThis.fetch): Promise<Writer[] | string> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  if (!token || !accountId || !ACCOUNT_ID.test(accountId)) return "Analytics is not configured";
  const rows = await sql(fetchImpl, token, accountId, activeWritersQuery(datasets(env).calls, Date.parse(`${from}T00:00:00Z`)));
  // One past the cap, so the answer still says `truncated`; Convex refuses a longer list as a query's argument.
  return typeof rows === "string" ? rows : writersOf(rows).slice(0, ACTIVE_WRITER_CAP + 1);
}

/** Analytics Engine's rows as account-days, anything malformed dropped. Pure. */
export function writersOf(rows: Row[]): Writer[] {
  const out: Writer[] = [];
  for (const row of rows) {
    const userId = typeof row.user === "string" ? row.user : "";
    const day = typeof row.day === "string" ? row.day.slice(0, 10) : "";
    const n = typeof row.n === "number" ? row.n : Number(row.n);
    // "2026-12-08 01:10:07", in UTC with nothing saying so.
    const at = typeof row.last === "string" ? Date.parse(`${row.last.replace(" ", "T")}Z`) : NaN;
    if (userId && DAY.test(day) && Number.isFinite(at) && Number.isFinite(n) && n > 0) out.push({ userId, day, at });
  }
  return out;
}

export const activePeopleValidator = v.object({
  from: v.string(),
  to: v.string(),
  days: v.number(),
  people: v.array(
    v.object({
      userId: v.id("users"),
      handle: v.union(v.string(), v.null()),
      /**
       * When they were last active in the range. A moment and not a day: the reader's own clock says which day it was,
       * and a UTC day read "Yesterday" from 7 PM in New York (Sayo, 2026-12-13).
       */
      lastAt: v.number(),
      activeDays: v.number(),
      /** Staff, a Tex developer, or a test, synthetic or archived account (`lib/staffAccounts.ts`). */
      staff: v.boolean(),
    }),
  ),
  truncated: v.boolean(),
  /** The first day everything since was read: before it, somebody missing from the list may have been active. */
  wholeFrom: v.string(),
});
export type ActivePeople = Infer<typeof activePeopleValidator>;

export const activeArgsValidator = v.object({
  window: v.number(),
  writers: v.array(v.object({ userId: v.string(), day: v.string(), at: v.number() })),
});

/** The days each account was active, and what the reads left out. */
export type ActivityByUser = {
  byUser: Map<string, { days: Set<string>; lastAt: number }>;
  truncated: boolean;
  /** The first UTC day everything since was read: `from`, or later when a read stopped at its limit. */
  wholeFrom: string;
};

/** Everyone's active days between `from` and `to`: their own texts here, joined with the app saves the action read. */
export async function activityByUser(ctx: QueryCtx, { from, to }: { from: string; to: string }, writers: Writer[]): Promise<ActivityByUser> {
  let truncated = writers.length > ACTIVE_WRITER_CAP;
  const byUser = new Map<string, { days: Set<string>; lastAt: number }>();
  const mark = (userId: string, day: string, at: number) => {
    if (day < from || day > to) return;
    let seen = byUser.get(userId);
    if (!seen) byUser.set(userId, (seen = { days: new Set(), lastAt: at }));
    seen.days.add(day);
    seen.lastAt = Math.max(seen.lastAt, at);
  };

  const owners = new Map<Id<"workspaces">, string | null>();
  const turns = await ctx.db
    .query("agentTurnMarks")
    .withIndex("by_at", (q) => q.gte("at", Date.parse(`${from}T00:00:00Z`)))
    // Newest first: past the cap it is the oldest that are left out, never the ones that say who is here now.
    .order("desc")
    .take(ACTIVE_TURN_SCAN + 1);
  // Which saves a full page left out isn't known, so no day is whole then.
  let wholeFrom = truncated ? dayKey(Date.parse(`${to}T00:00:00Z`) + DAY_MS) : from;
  if (turns.length > ACTIVE_TURN_SCAN) {
    truncated = true;
    // The oldest day read may be part read, so the first whole one is the day after it.
    const next = dayKey(turns[ACTIVE_TURN_SCAN - 1]!.at + DAY_MS);
    if (next > wholeFrom) wholeFrom = next;
  }
  for (const turn of turns.slice(0, ACTIVE_TURN_SCAN)) {
    // Their own text in a group chat (`lib/groupTexter.ts`), as the usage export counts it.
    if (turn.texter !== undefined) {
      mark(turn.texter, dayKey(turn.at), turn.at);
      continue;
    }
    // The usage export's rule (`usagePeople.exportRows`): a person's own text, a 1:1 turn (or one from before turns
    // had a kind) in their personal workspace.
    if (turn.client !== "texts" || (turn.kind !== undefined && turn.kind !== "one")) continue;
    if (!owners.has(turn.workspaceId)) {
      const workspace: Doc<"workspaces"> | null = await ctx.db.get(turn.workspaceId);
      owners.set(turn.workspaceId, workspace?.kind === "personal" ? (workspace.createdBy as string) : null);
    }
    const userId = owners.get(turn.workspaceId);
    if (userId) mark(userId, dayKey(turn.at), turn.at);
  }
  for (const writer of writers.slice(0, ACTIVE_WRITER_CAP)) {
    const userId = ctx.db.normalizeId("users", writer.userId);
    if (userId !== null) mark(userId, writer.day, writer.at);
  }
  return { byUser, truncated, wholeFrom };
}

/** Everyone active between `from` and today, one row each. */
export async function activePeopleHandler(ctx: QueryCtx, now: number, window: number, writers: Writer[]): Promise<ActivePeople> {
  const { from, to, days } = activeRange(window, now);
  const { byUser, truncated, wholeFrom } = await activityByUser(ctx, { from, to }, writers);
  const test = await testUserIds(ctx);
  const staff = await staffUserIds(ctx);
  const people: ActivePeople["people"] = [];
  for (const [userId, seen] of byUser) {
    const id = userId as Id<"users">;
    if (test.has(id) || (await ctx.db.get(id)) === null) continue;
    people.push({ userId: id, handle: await usernameOf(ctx, id), lastAt: seen.lastAt, activeDays: seen.days.size, staff: staff.has(id) });
  }
  people.sort(
    (a, b) =>
      b.activeDays - a.activeDays ||
      b.lastAt - a.lastAt ||
      (a.handle ?? "￿").localeCompare(b.handle ?? "￿"),
  );
  return { from, to, days, people, truncated, wholeFrom };
}

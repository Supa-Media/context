/**
 * Who was active, for the staff console's Active people page (Sayo through Billy, 2026-12-08, SUPA-188: "in the admin
 * console see those who have been active and we can specify time ranges. it should have the option to remove staff
 * from the count as well").
 *
 * Active means what the scorecard's Active humans means (`data/metrics/active-humans.md` in @supa, built by the usage
 * run, `apps/mcp/src/data/sync/runUsage.js`): on a UTC day the person texted Tex themselves (a 1:1 turn in their
 * personal workspace, `agentTurnMarks`) or saved a note in the app. The usage sheet reads the app saves from
 * `usagePeopleDaily`, whose ids the control plane can't turn back into accounts, so this page reads the same saves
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
  return `SELECT index1 AS user, toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, sum(_sample_interval * double1) AS n FROM ${dataset} WHERE timestamp >= toDateTime(${Math.floor(since / 1000)}) AND blob1 = 'person-note' AND blob3 = 'app' GROUP BY user, day LIMIT 50000 FORMAT JSON`;
}

export type Writer = { userId: string; day: string };

/** Each account-day with a note saved in the app since `from`, or why they could not be read. */
export async function activeWriters(env: TexStatsEnv, from: string, fetchImpl: Fetcher = globalThis.fetch): Promise<Writer[] | string> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  if (!token || !accountId || !ACCOUNT_ID.test(accountId)) return "Analytics is not configured";
  const rows = await sql(fetchImpl, token, accountId, activeWritersQuery(datasets(env).calls, Date.parse(`${from}T00:00:00Z`)));
  return typeof rows === "string" ? rows : writersOf(rows);
}

/** Analytics Engine's rows as account-days, anything malformed dropped. Pure. */
export function writersOf(rows: Row[]): Writer[] {
  const out: Writer[] = [];
  for (const row of rows) {
    const userId = typeof row.user === "string" ? row.user : "";
    const day = typeof row.day === "string" ? row.day.slice(0, 10) : "";
    const n = typeof row.n === "number" ? row.n : Number(row.n);
    if (userId && DAY.test(day) && Number.isFinite(n) && n > 0) out.push({ userId, day });
  }
  return out;
}

export const activePeopleValidator = v.object({
  from: v.string(),
  to: v.string(),
  days: v.number(),
  people: v.array(
    v.object({
      handle: v.union(v.string(), v.null()),
      /** The last UTC day they were active in the range. */
      lastActive: v.string(),
      activeDays: v.number(),
      /** Staff, a Tex developer, or a test or synthetic account (`lib/staffAccounts.ts`). */
      staff: v.boolean(),
    }),
  ),
  truncated: v.boolean(),
});
export type ActivePeople = Infer<typeof activePeopleValidator>;

export const activeArgsValidator = v.object({
  window: v.number(),
  writers: v.array(v.object({ userId: v.string(), day: v.string() })),
});

/** Everyone active between `from` and today: their own texts here, joined with the app saves the action read. */
export async function activePeopleHandler(ctx: QueryCtx, now: number, window: number, writers: Writer[]): Promise<ActivePeople> {
  const { from, to, days } = activeRange(window, now);
  let truncated = writers.length > ACTIVE_WRITER_CAP;
  const byUser = new Map<string, Set<string>>();
  const mark = (userId: string, day: string) => {
    if (day < from || day > to) return;
    let set = byUser.get(userId);
    if (!set) byUser.set(userId, (set = new Set()));
    set.add(day);
  };

  const owners = new Map<Id<"workspaces">, string | null>();
  const turns = await ctx.db
    .query("agentTurnMarks")
    .withIndex("by_at", (q) => q.gte("at", Date.parse(`${from}T00:00:00Z`)))
    .take(ACTIVE_TURN_SCAN + 1);
  if (turns.length > ACTIVE_TURN_SCAN) truncated = true;
  for (const turn of turns.slice(0, ACTIVE_TURN_SCAN)) {
    // The usage export's rule (`usagePeople.exportRows`): a person's own text, a 1:1 turn (or one from before turns
    // had a kind) in their personal workspace.
    if (turn.client !== "texts" || (turn.kind !== undefined && turn.kind !== "one")) continue;
    if (!owners.has(turn.workspaceId)) {
      const workspace: Doc<"workspaces"> | null = await ctx.db.get(turn.workspaceId);
      owners.set(turn.workspaceId, workspace?.kind === "personal" ? (workspace.createdBy as string) : null);
    }
    const userId = owners.get(turn.workspaceId);
    if (userId) mark(userId, dayKey(turn.at));
  }
  for (const writer of writers.slice(0, ACTIVE_WRITER_CAP)) {
    const userId = ctx.db.normalizeId("users", writer.userId);
    if (userId !== null) mark(userId, writer.day);
  }

  const test = await testUserIds(ctx);
  const staff = await staffUserIds(ctx);
  const people: ActivePeople["people"] = [];
  for (const [userId, set] of byUser) {
    const id = userId as Id<"users">;
    if (test.has(id) || (await ctx.db.get(id)) === null) continue;
    const sorted = [...set].sort();
    people.push({ handle: await usernameOf(ctx, id), lastActive: sorted[sorted.length - 1], activeDays: sorted.length, staff: staff.has(id) });
  }
  people.sort(
    (a, b) =>
      b.activeDays - a.activeDays ||
      b.lastActive.localeCompare(a.lastActive) ||
      (a.handle ?? "￿").localeCompare(b.handle ?? "￿"),
  );
  return { from, to, days, people, truncated };
}

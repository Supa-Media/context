/**
 * Who uses Context the most: each account's last 30 days, for the staff console's People page (Dev, 2026-11-28:
 * "see who are the users that use our apps the most ... how many texts sent, notes created").
 *
 * Counts only, never a word, a path or a note's name, like the rest of the console (`functions/admin.ts`):
 * - **Texts**: their own 1:1 texts to Tex, the turns in their personal workspace (`agentTurnMarks`, kept 30 days).
 *   A group chat's turn runs on its sponsor's grant, so it says nothing about who texted, and is left out.
 * - **AI client calls**: tool calls into their personal workspace (`usageCounts.ts`; before 2027-01-02, `usageDaily`).
 * - **Notes created, edited and read**, by them in the app or by an AI client (or Tex) for them, anywhere, and the
 *   **MCP tokens** their AI clients sent and got back: the gateway's `person-note`, `person-read` and
 *   `person-tokens` points by account id (`apps/mcp/src/observability/callCounts.js`), read from Analytics Engine with
 *   the staff stats' token. Those points start the day they shipped.
 * - **Active days**: days with any of those, or with their personal workspace active in the app or an AI client
 *   (`usageActiveDaily`).
 *
 * The control plane's part is an internal query (`activityRows`); the action joins it with the notes.
 */

import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { dayKey } from "../usage";
import { activePeopleValidator } from "./activePeople";
import { growthTotalsValidator } from "./growthTotals";
import { datasets, sql, type Fetcher, type Row, type TexStatsEnv } from "./texStats";

export const ACTIVITY_DAYS = 30;
const DAY_MS = 86_400_000;
/**
 * Rows one read takes from each table; past it the answer says `truncated`, and the page says so.
 *
 * `calls` reads `usageDaily`, where a workspace's day may be up to eight rows, summed below (written by
 * nothing since 2027-01-02; `usageCounts.ts` has the days since). It was 2,000 when a workspace-day was one row; at 12,000 the three reads take 24,000 of
 * Convex's 32,000 documents per query, leaving the rest for the owner lookups.
 */
export const ACTIVITY_SCAN = { turns: 8_000, calls: 12_000, active: 4_000 } as const;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;

/** The 30 UTC days the page shows, oldest first, ending today. */
export function activityDays(now: number): string[] {
  return Array.from({ length: ACTIVITY_DAYS }, (_, i) => dayKey(now - (ACTIVITY_DAYS - 1 - i) * DAY_MS));
}

type Split = { app: number; ai: number };
type DayTally = { texts: number; calls: number; created: Split; edited: Split; read: Split; tokensIn: number; tokensOut: number; active: boolean };
type Tally = Map<string, Map<string, DayTally>>;

function tallyOf(tally: Tally, userId: string, day: string): DayTally {
  let days = tally.get(userId);
  if (!days) tally.set(userId, (days = new Map()));
  let entry = days.get(day);
  if (!entry) days.set(day, (entry = { texts: 0, calls: 0, created: { app: 0, ai: 0 }, edited: { app: 0, ai: 0 }, read: { app: 0, ai: 0 }, tokensIn: 0, tokensOut: 0, active: false }));
  return entry;
}

export const activityRowsValidator = v.object({
  people: v.array(
    v.object({
      userId: v.id("users"),
      days: v.array(v.object({ day: v.string(), texts: v.number(), calls: v.number(), active: v.boolean() })),
    }),
  ),
  truncated: v.boolean(),
  /** Only when the Active people page asked (`activePeople.ts`); `people` is empty then. */
  active: v.optional(activePeopleValidator),
  /** Only when the Growth page asked (`growthTotals.ts`): counts, nobody's name; `people` is empty then. */
  totals: v.optional(growthTotalsValidator),
});
export type ActivityRows = Infer<typeof activityRowsValidator>;

/** `WorkspaceDays` (`usageCounts.ts`): what the action read from Analytics Engine, for this query to put on accounts. */
export const workspaceDaysValidator = v.array(v.object({ workspaceId: v.string(), days: v.array(v.object({ day: v.string(), calls: v.number() })) }));

/** Texts, AI client calls and active days per account: the control plane's own rows, and the counts in `counted`. */
export async function activityRowsHandler(ctx: QueryCtx, now: number, counted: Infer<typeof workspaceDaysValidator> = []): Promise<ActivityRows> {
  const days = activityDays(now);
  const first = days[0];
  const since = Date.parse(`${first}T00:00:00Z`);
  let truncated = false;
  const owners = new Map<Id<"workspaces">, string | null>();
  const ownerOf = async (id: Id<"workspaces">): Promise<string | null> => {
    if (!owners.has(id)) {
      const workspace: Doc<"workspaces"> | null = await ctx.db.get(id);
      owners.set(id, workspace?.kind === "personal" ? (workspace.createdBy as string) : null);
    }
    return owners.get(id) ?? null;
  };
  const tally: Tally = new Map();

  const turns = await ctx.db
    .query("agentTurnMarks")
    .withIndex("by_at", (q) => q.gte("at", since))
    .take(ACTIVITY_SCAN.turns + 1);
  if (turns.length > ACTIVITY_SCAN.turns) truncated = true;
  for (const turn of turns.slice(0, ACTIVITY_SCAN.turns)) {
    // Only a text the person sent: a 1:1 turn. A heartbeat, a routine, a job, a group's turn or the app's chat is not
    // one, and a mark from before turns had a kind can't say, so it is left out too.
    if (turn.client !== "texts" || turn.kind !== "one") continue;
    const userId = await ownerOf(turn.workspaceId);
    if (userId) tallyOf(tally, userId, dayKey(turn.at)).texts += 1;
  }

  const calls = await ctx.db
    .query("usageDaily")
    .withIndex("by_metric_day", (q) => q.eq("metric", "mcp.tool_call").gte("day", first))
    .take(ACTIVITY_SCAN.calls + 1);
  if (calls.length > ACTIVITY_SCAN.calls) truncated = true;
  for (const row of calls.slice(0, ACTIVITY_SCAN.calls)) {
    if (!row.workspaceId) continue;
    const userId = await ownerOf(row.workspaceId);
    // Summed per row: one workspace-day may be several shard rows.
    if (userId) tallyOf(tally, userId, row.day).calls += row.count;
  }

  const active = await ctx.db
    .query("usageActiveDaily")
    .withIndex("by_day", (q) => q.gte("day", first))
    .take(ACTIVITY_SCAN.active + 1);
  if (active.length > ACTIVITY_SCAN.active) truncated = true;
  for (const row of active.slice(0, ACTIVITY_SCAN.active)) {
    const userId = await ownerOf(row.workspaceId);
    if (userId) tallyOf(tally, userId, row.day).active = true;
  }

  for (const { workspaceId, days: counts } of counted) {
    const id = ctx.db.normalizeId("workspaces", workspaceId);
    const userId = id === null ? null : await ownerOf(id);
    if (!userId) continue;
    for (const { day, calls: n } of counts) {
      const entry = tallyOf(tally, userId, day);
      entry.calls += n;
      entry.active = true;
    }
  }

  const people = [...tally.entries()].map(([userId, byDay]) => ({
    userId: userId as Id<"users">,
    days: [...byDay.entries()].map(([day, t]) => ({ day, texts: t.texts, calls: t.calls, active: t.active || t.texts > 0 || t.calls > 0 })),
  }));
  return { people, truncated };
}

const split = v.object({ app: v.number(), ai: v.number() });

export const peopleActivityValidator = v.object({
  people: v.array(
    v.object({
      userId: v.id("users"),
      activeDays: v.number(),
      texts: v.number(),
      calls: v.number(),
      /** Notes created, edited and read: by them in the app, and by an AI client or Tex for them. */
      created: split,
      edited: split,
      read: split,
      tokensIn: v.number(),
      tokensOut: v.number(),
      /** Texts and notes created or edited on each of the 30 days, oldest first. */
      daily: v.array(v.number()),
    }),
  ),
  truncated: v.boolean(),
  /** Why notes and tokens could not be counted: not configured, or Cloudflare's answer. Null when they were. */
  notesError: v.union(v.string(), v.null()),
  /** The Active people page's answer, when it asked with `window` (`activePeople.ts`); `people` is empty then. */
  active: v.optional(activePeopleValidator),
  /** Only when the Growth page asked (`growthTotals.ts`): counts, nobody's name; `people` is empty then. */
  totals: v.optional(growthTotalsValidator),
});
export type PeopleActivity = Infer<typeof peopleActivityValidator>;

/** The SQL asked of Analytics Engine: fixed names and a number only, never a request's text. Exported for the test. */
export function personNotesQuery(dataset: string, since: number): string {
  return `SELECT index1 AS user, blob1 AS kind, blob2 AS what, blob3 AS by, toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, sum(_sample_interval * double1) AS n FROM ${dataset} WHERE timestamp >= toDateTime(${Math.floor(since / 1000)}) AND blob1 IN ('person-note', 'person-read', 'person-tokens') GROUP BY user, kind, what, by, day LIMIT 50000 FORMAT JSON`;
}

/** Notes created and changed per account per day, or why they could not be read. */
export async function personNotes(env: TexStatsEnv, now: number, fetchImpl: Fetcher = globalThis.fetch): Promise<Row[] | string> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  if (!token || !accountId || !ACCOUNT_ID.test(accountId)) return "Analytics is not configured";
  const since = Date.parse(`${activityDays(now)[0]}T00:00:00Z`);
  return await sql(fetchImpl, token, accountId, personNotesQuery(datasets(env).calls, since));
}

const count = (value: unknown): number => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/** The two joined into each account's 30 days: totals, active days and texts-and-notes by day. Pure. */
export function joinActivity(rows: ActivityRows, notes: Row[] | string, now: number): PeopleActivity {
  const days = activityDays(now);
  const at = new Map(days.map((d, i) => [d, i]));
  const tally: Tally = new Map();
  for (const person of rows.people) {
    for (const d of person.days) {
      if (!at.has(d.day)) continue;
      const t = tallyOf(tally, person.userId, d.day);
      t.texts += d.texts;
      t.calls += d.calls;
      t.active = t.active || d.active;
    }
  }
  if (typeof notes !== "string") {
    for (const row of notes) {
      const user = typeof row.user === "string" ? row.user : "";
      const day = typeof row.day === "string" ? row.day.slice(0, 10) : "";
      if (!user || !at.has(day)) continue;
      const by = row.by === "app" ? "app" : row.by === "ai" ? "ai" : null;
      const n = count(row.n);
      if (by === null || n === 0) continue;
      const t = tallyOf(tally, user, day);
      if (row.kind === "person-note" && row.what === "created") t.created[by] += n;
      else if (row.kind === "person-note" && row.what === "edited") t.edited[by] += n;
      else if (row.kind === "person-read" && row.what === "note") t.read[by] += n;
      else if (row.kind === "person-tokens" && row.what === "in") t.tokensIn += n;
      else if (row.kind === "person-tokens" && row.what === "out") t.tokensOut += n;
      else continue;
      t.active = true;
    }
  }
  const add = (a: Split, b: Split) => ({ app: a.app + b.app, ai: a.ai + b.ai });
  const people = [...tally.entries()].map(([userId, byDay]) => {
    const daily = days.map(() => 0);
    let total = { texts: 0, calls: 0, activeDays: 0, created: { app: 0, ai: 0 }, edited: { app: 0, ai: 0 }, read: { app: 0, ai: 0 }, tokensIn: 0, tokensOut: 0 };
    for (const [day, t] of byDay) {
      daily[at.get(day)!] = t.texts + t.created.app + t.created.ai + t.edited.app + t.edited.ai;
      total = {
        texts: total.texts + t.texts,
        calls: total.calls + t.calls,
        activeDays: total.activeDays + (t.active ? 1 : 0),
        created: add(total.created, t.created),
        edited: add(total.edited, t.edited),
        read: add(total.read, t.read),
        tokensIn: total.tokensIn + t.tokensIn,
        tokensOut: total.tokensOut + t.tokensOut,
      };
    }
    return { userId: userId as Id<"users">, ...total, daily };
  });
  return { people, truncated: rows.truncated, notesError: typeof notes === "string" ? notes : null };
}

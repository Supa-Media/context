/**
 * The staff console's Growth page in counts (SUPA-364; brief `projects/growth-page-redesign/brief.md` in @supa): new
 * people, whether they were active on their first day, who came back, where they came from and whether they stay.
 *
 * Numbers only: no id, name or address leaves here, and in the weekly table a count under `MIN_SHOWN` is not given
 * either. Staff, test, synthetic and archived accounts are left out of all of it (`lib/staffAccounts.ts`).
 *
 * The definitions are the usage sheets' (`apps/mcp/src/data/sync/runUsage.js`, `usageCohorts.js`), in whole UTC days:
 * - **Active** on a day: texted Tex, or saved a note in the app (`activePeople.ts`).
 * - **First day**: active on the sign-up day or the day after. The headline figure's 7 days end one day before the other
 *   two's, so everyone in it has had both days, and so does the 7 it is compared with.
 * - **Came back**: active on a day of the week, and on another day in the 7 before that one.
 * - **Second week**: active on any day 8 to 14 after the sign-up day.
 * - **A week** runs Monday to Sunday, and only finished ones are counted.
 *
 * Texts are kept 30 days, so an older activity figure reads `gone`, and one whose days aren't over reads `early`: never
 * a 0 nobody measured.
 */

import { v, type Infer } from "convex/values";
import type { SignupChannel } from "@context/shared";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { staffUserIds } from "../staffAccounts";
import { dayKey } from "../usage";
import { ACTIVE_MAX_DAYS, activeRange, activityByUser, type Writer } from "./activePeople";

const DAY_MS = 86_400_000;
/** Finished weeks in the chart, and how many of them the "Do they stay?" table shows. */
export const GROWTH_WEEKS = 8;
export const STAY_WEEKS = 4;
export const SOURCE_DAYS = 30;
/** Sign-up channels are recorded from this day (`functions/signupChannels.ts`). */
export const SOURCES_FROM = "2026-11-28";
/** The fewest people a figure in the weekly table may name, as in `cohorts.csv`. */
export const MIN_SHOWN = 5;
/** Accounts, and channel rows, one answer reads; past it the answer says `cut`. */
export const GROWTH_SCAN = 5_000;

const SOURCE_OF: Record<SignupChannel, "tex" | "direct" | "other" | "invited" | "found"> = {
  tex: "tex",
  direct: "direct",
  other: "other",
  agent: "other",
  invite: "invited",
  invitation: "invited",
  referral: "invited",
  guest_pass: "invited",
  search: "found",
  ai: "found",
  social: "found",
};

const range = { from: v.string(), to: v.string() };
const pair = v.object({ count: v.number(), of: v.number() });
/** A pair over days of its own. */
const dated = v.object({ ...range, count: v.number(), of: v.number() });
/** `under`: fewer than `MIN_SHOWN`. `early`: its days aren't over. `gone`: no longer kept. `unread`: could not be read now. */
const cell = v.union(
  v.object({ is: v.literal("count"), count: v.number() }),
  v.object({ is: v.union(v.literal("under"), v.literal("early"), v.literal("gone"), v.literal("unread")) }),
);

export const growthTotalsValidator = v.object({
  /** The last 7 full days; `before` is the 7 before them. Null: could not be read, or no longer kept. */
  week: v.object({
    ...range,
    people: v.number(),
    before: v.number(),
    /** The 7 days ending one day before this week's, and the 7 before those: their own days, so they say which. */
    firstDay: v.union(dated, v.null()),
    firstDayBefore: v.union(dated, v.null()),
    cameBack: v.union(pair, v.null()),
    cameBackBefore: v.union(pair, v.null()),
  }),
  /** Finished weeks, oldest first. */
  weeks: v.array(v.object({ ...range, people: v.number() })),
  /** The newest of the same weeks, newest first. */
  stay: v.array(v.object({ ...range, people: v.number(), firstDay: cell, secondWeek: cell })),
  sources: v.object({
    ...range,
    people: v.number(),
    tex: v.number(),
    direct: v.number(),
    other: v.number(),
    invited: v.number(),
    /** Search, an AI's answer, or social. */
    found: v.number(),
    /** Signed up with no channel on record: always said, never dropped. */
    unknown: v.number(),
  }),
  /** A read stopped at its limit, so a number here can be low. */
  cut: v.boolean(),
});
export type GrowthTotals = Infer<typeof growthTotalsValidator>;
type Cell = Infer<typeof cell>;

export const growthTotalsArgs = v.object({
  /** The app's saves by account and day; null when they could not be read. */
  writers: v.union(v.null(), v.array(v.object({ userId: v.string(), day: v.string(), at: v.number() }))),
});

/** One account that counts: its id, the start of its sign-up day, and its channel. */
export type GrowthSignup = { id: string; day: number; channel?: SignupChannel };

/** The start of the UTC Monday of the week `at` falls in. */
function mondayOf(at: number): number {
  const day = Math.floor(at / DAY_MS) * DAY_MS;
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

/**
 * The counts, from facts already read. Pure. `active` holds each account's active days (`YYYY-MM-DD`), null when they
 * could not be read, and `keptFrom` is the first day they are whole.
 */
export function growthTotalsOf(now: number, signups: readonly GrowthSignup[], active: ReadonlyMap<string, ReadonlySet<string>> | null, keptFrom: string, cut = false): GrowthTotals {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const kept = Date.parse(`${keptFrom}T00:00:00Z`);
  const ago = (days: number) => today - days * DAY_MS;
  const span = (from: number, days: number) => ({ from: dayKey(from), to: dayKey(from + (days - 1) * DAY_MS) });
  const joinedIn = (from: number, days: number) => signups.filter((s) => s.day >= from && s.day < from + days * DAY_MS);
  const activeOn = (id: string, day: number) => active?.get(id)?.has(dayKey(day)) === true;
  const activeAfter = (s: GrowthSignup, first: number, last: number) => {
    for (let n = first; n <= last; n += 1) if (activeOn(s.id, s.day + n * DAY_MS)) return true;
    return false;
  };

  const firstDay = (from: number) => {
    if (active === null || from < kept) return null;
    const people = joinedIn(from, 7);
    return { ...span(from, 7), count: people.filter((s) => activeAfter(s, 0, 1)).length, of: people.length };
  };
  const cameBack = (from: number) => {
    // The first day of the week looks back 7 more.
    if (active === null || from - 7 * DAY_MS < kept) return null;
    let of = 0;
    let count = 0;
    for (const id of active.keys()) {
      const days = [0, 1, 2, 3, 4, 5, 6].map((n) => from + n * DAY_MS).filter((day) => activeOn(id, day));
      if (days.length === 0) continue;
      of += 1;
      if (days.some((day) => [1, 2, 3, 4, 5, 6, 7].some((n) => activeOn(id, day - n * DAY_MS)))) count += 1;
    }
    return { count, of };
  };

  /** A weekly figure: active on some day `first` to `last` after sign-up. */
  const weekly = (monday: number, people: readonly GrowthSignup[], first: number, last: number): Cell => {
    if (now < monday + (7 + last) * DAY_MS) return { is: "early" };
    if (active === null) return { is: "unread" };
    if (monday + first * DAY_MS < kept) return { is: "gone" };
    const count = people.filter((s) => activeAfter(s, first, last)).length;
    return count < MIN_SHOWN ? { is: "under" } : { is: "count", count };
  };

  const mondays = Array.from({ length: GROWTH_WEEKS }, (_, i) => mondayOf(now) - (GROWTH_WEEKS - i) * 7 * DAY_MS);
  const sourcesFrom = Math.max(ago(SOURCE_DAYS), Date.parse(`${SOURCES_FROM}T00:00:00Z`));
  const sources = { tex: 0, direct: 0, other: 0, invited: 0, found: 0, unknown: 0 };
  const sourced = signups.filter((s) => s.day >= sourcesFrom && s.day < today);
  for (const s of sourced) sources[s.channel === undefined ? "unknown" : SOURCE_OF[s.channel]] += 1;

  return {
    week: {
      ...span(ago(7), 7),
      people: joinedIn(ago(7), 7).length,
      before: joinedIn(ago(14), 7).length,
      // Yesterday's sign-ups still have today to count.
      firstDay: firstDay(ago(8)),
      firstDayBefore: firstDay(ago(15)),
      cameBack: cameBack(ago(7)),
      cameBackBefore: cameBack(ago(14)),
    },
    weeks: mondays.map((monday) => ({ ...span(monday, 7), people: joinedIn(monday, 7).length })),
    stay: mondays.slice(-STAY_WEEKS).reverse().map((monday) => {
      const people = joinedIn(monday, 7);
      return { ...span(monday, 7), people: people.length, firstDay: weekly(monday, people, 0, 1), secondWeek: weekly(monday, people, 8, 14) };
    }),
    sources: { from: dayKey(sourcesFrom), to: dayKey(ago(1)), people: sourced.length, ...sources },
    cut,
  };
}

/** The reads behind the counts. */
export async function growthTotalsHandler(ctx: QueryCtx, now: number, writers: Writer[] | null): Promise<GrowthTotals> {
  const leftOut = await staffUserIds(ctx);
  // The oldest chart week starts at most 8 weeks and 6 days ago, further back than any other figure looks.
  const since = mondayOf(now) - GROWTH_WEEKS * 7 * DAY_MS;
  const users = await ctx.db
    .query("users")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .order("desc")
    .take(GROWTH_SCAN + 1);
  // A channel row is written at or after its account.
  const rows = await ctx.db
    .query("signupChannels")
    .withIndex("by_at", (q) => q.gte("at", now - (SOURCE_DAYS + 1) * DAY_MS))
    .order("desc")
    .take(GROWTH_SCAN + 1);
  const channels = new Map(rows.map((row) => [row.userId, row.channel]));
  const signups = users
    .filter((user) => !leftOut.has(user._id))
    .map((user) => ({ id: user._id as string, day: Math.floor(user._creationTime / DAY_MS) * DAY_MS, channel: channels.get(user._id) }));
  let cut = users.length > GROWTH_SCAN || rows.length > GROWTH_SCAN;
  const { from, to } = activeRange(ACTIVE_MAX_DAYS, now);
  if (writers === null) return growthTotalsOf(now, signups, null, from, cut);

  const { byUser, truncated, wholeFrom } = await activityByUser(ctx, { from, to }, writers);
  cut ||= truncated;
  const active = new Map<string, ReadonlySet<string>>();
  for (const [userId, seen] of byUser) {
    const id = userId as Id<"users">;
    if (!leftOut.has(id) && (await ctx.db.get(id)) !== null) active.set(userId, seen.days);
  }
  return growthTotalsOf(now, signups, active, wholeFrom, cut);
}

/**
 * Group-chat guests who start their own chat with Tex, counted by week (@supa SUPA-348; approved by the CTO and the
 * DevOps lead, 2026-12-24; `docs/decisions/data-and-metrics/usage-source.md`).
 *
 * A guest whose text makes Tex start working in a group is recorded by number, in `textGroupUsage`, in the control
 * plane only. In a group Tex is set up in, that is nearly every text, tagged or not, answered or not: so `guests` is the
 * most who could have asked Tex something, never how many did. Whether they then texted Tex themselves is in
 * `agentTurnMarks`, by their account. This joins the two here, so the number never leaves: what is answered is a
 * week and two counts, and a count under `MIN_GUESTS`, zero included, is answered as null, so a week of one or two people
 * is never told apart from a week of none.
 *
 * Nothing is stored for it, not even an index (Convex keeps sign-in only, `convex-auth-only.md`): the usage export works
 * it out from the chats seen in those weeks, and only when the run asks, which it does while its sheet exists.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { personalWorkspaceOf } from "../textLinks";
import { isFictionalPhone } from "./testAccounts";
import { linkedUser } from "./textGroupAccounts";
import { dayKey } from "./usage";

const DAY_MS = 86_400_000;
/** The fewest people a count may name. */
export const MIN_GUESTS = 5;
/** This week and the three before: every day of them, and the days after, is inside the 30 days turn marks are kept. */
export const GUEST_WEEKS = 4;
/** A guest has the first day a text of theirs made Tex start working that week, and this many after it, to text Tex. */
export const OWN_CHAT_DAYS = 7;
/**
 * Most chats, newest first, and most usage rows of them all together, read for a count; past either the export says it was
 * cut and answers no week. The rows share one limit because one query may read 32,000 documents, and past that it throws, which would stop
 * every usage sheet and not just this one.
 */
const MAX_CHATS = 2000;
export const MAX_USAGE_ROWS = 5000;
/**
 * No chat or guest is begun once the export has made this many `db.get` and `db.query` calls. Convex allows one query
 * 4,096 (docs.convex.dev/production/state/limits) and refuses the whole export past it, which would stop every usage
 * sheet. The rest of the export runs first and its calls count here, so this takes only what it left. One guest costs at
 * most 204 (their number, the pause, 200 memberships' workspaces and the list of them, their turns), so the last one
 * begun ends by 4,003, with a little over for how Convex may count.
 */
const MAX_CALLS = 3800;
/** `textGroupUsage.who` for a guest: their number after this (`textGroupUsage.ts` `usageWho`). */
const GUEST = "phone:";

/** The days a longer count covers (`guestOwnChatStretch`): three weeks, so with `OWN_CHAT_DAYS` it ends on day 28. */
export const STRETCH_DAYS = 21;
/** The first moment past it at which a mark of its first day may be gone (`AGENT_TURN_RETENTION_MS`). */
const STRETCH_LAST_DAY = 30;

/** One total over three weeks (`guestOwnChatStretch`). No `guests`: it can't say how many asked Tex something. */
export interface GuestStretch {
  /** The Monday it begins, UTC. */
  start: string;
  /** Different guests who texted Tex 1:1 within `OWN_CHAT_DAYS` days of their first day in it; null when under `MIN_GUESTS`. */
  ownChat: number | null;
}

export interface GuestWeek {
  /** The week's Monday, UTC. */
  week: string;
  /** Different guests whose texts made Tex start working in a group that week; null when under `MIN_GUESTS`. */
  guests: number | null;
  /**
   * Of them, who texted Tex 1:1 within `OWN_CHAT_DAYS` days; null when under `MIN_GUESTS`. The gateway no longer writes it
   * (`usageGuestChats.js`). It is still answered because a gateway from before that writes a missing one as `<5`, over a
   * number the longer count has to see.
   */
  ownChat: number | null;
  /** True once every guest of the week has had their days in full. */
  final: boolean;
}

/** A person's own 1:1 text to Tex: a group's turn runs on its sponsor's grant, so it can't say who texted. */
export function isOwnText(turn: Pick<Doc<"agentTurnMarks">, "client" | "kind">): boolean {
  return turn.client === "texts" && (turn.kind === undefined || turn.kind === "one");
}

/** `ctx` with every `db.get` and `db.query` counted, starting from `before`. */
export function countCalls(ctx: QueryCtx, before = 0): { ctx: QueryCtx; made: () => number } {
  let made = before;
  const counting = <T extends (...args: never[]) => unknown>(call: T): T => ((...args: never[]) => ((made += 1), call(...args))) as T;
  const db = Object.assign(Object.create(ctx.db) as QueryCtx["db"], { get: counting(ctx.db.get.bind(ctx.db)), query: counting(ctx.db.query.bind(ctx.db)) });
  return { ctx: { ...ctx, db }, made: () => made };
}

const hidden = (count: number): number | null => (count < MIN_GUESTS ? null : count);

/** The Monday (UTC, ms) of the week `at` falls in. */
function mondayOf(at: number): number {
  const day = Math.floor(at / DAY_MS) * DAY_MS;
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

/**
 * The last `GUEST_WEEKS` weeks' counts, oldest first, leaving out `staff` (test and synthetic accounts among them).
 * `callsBefore` is what this query has already spent of `MAX_CALLS`. When that runs out the count is cut, and the week
 * it was on and those after it are not answered: a week nobody finished counting would read as a small one. Past
 * `MAX_CHATS` or `maxRows` no week is answered, so the sheet keeps the rows it has (Growth lead, 2026-12-24).
 */
export async function guestOwnChatWeeks(plain: QueryCtx, now: number, staff: ReadonlySet<Id<"users">>, maxRows = MAX_USAGE_ROWS, callsBefore = 0, accounts: Accounts = new Map()): Promise<{ weeks: GuestWeek[]; cut: boolean; calls: number; rowsLeft: number }> {
  const { ctx, made } = countCalls(plain, callsBefore);
  const spent = () => made() >= MAX_CALLS;
  if (spent()) return { weeks: [], cut: true, calls: made(), rowsLeft: maxRows };
  const oldest = mondayOf(now) - (GUEST_WEEKS - 1) * 7 * DAY_MS;
  const { tags, cut, rowsLeft } = await firstTags(ctx, { from: oldest, bucketOf: mondayOf }, maxRows, spent);
  // Chats or rows left unread can belong to any week, so every week would read too low: none is answered.
  if (cut) return { weeks: [], cut: true, calls: made(), rowsLeft };
  const weeks: GuestWeek[] = [];
  for (let monday = oldest; monday <= now; monday += 7 * DAY_MS) {
    if (spent()) return { weeks, cut: true, calls: made(), rowsLeft };
    let guests = 0;
    let ownChat = 0;
    for (const [phone, day] of tags.get(monday) ?? []) {
      if (spent()) return { weeks, cut: true, calls: made(), rowsLeft };
      const userId = await accountOf(ctx, accounts, phone);
      if (userId !== null && staff.has(userId)) continue;
      guests += 1;
      if (userId !== null && (await textedTex(ctx, userId, day, day + (OWN_CHAT_DAYS + 1) * DAY_MS))) ownChat += 1;
    }
    weeks.push({ week: dayKey(monday), guests: hidden(guests), ownChat: hidden(ownChat), final: now >= monday + (7 + OWN_CHAT_DAYS) * DAY_MS });
  }
  return { weeks, cut: false, calls: made(), rowsLeft };
}

/**
 * The total over the three weeks from `start` (a Monday, `YYYY-MM-DD`): different guests, each from their first day in the
 * three weeks, who texted Tex 1:1 within `OWN_CHAT_DAYS` days of it. Null when there is nothing to answer: `start` is not
 * a Monday, or it is not day 28 or 29 after it. Before that somebody's days are still running, and after it the first
 * marks are deleted, so the total would read low and nobody could tell.
 *
 * Which Mondays may be asked for, so that no two totals overlap, is the gateway's (`usageGuestChats.js`).
 *
 * It reads its own rows after `guestOwnChatWeeks`, on the calls and rows that left, so asking for it never changes a
 * week's count or reads more than one count may; `accounts` is the numbers that count already looked up. Cut by any limit, it answers no total at all.
 */
export async function guestOwnChatStretch(plain: QueryCtx, start: string, now: number, staff: ReadonlySet<Id<"users">>, maxRows = MAX_USAGE_ROWS, callsBefore = 0, accounts: Accounts = new Map()): Promise<{ stretch: GuestStretch } | { cut: true } | null> {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(start) ? Date.parse(`${start}T00:00:00Z`) : Number.NaN;
  if (!Number.isFinite(from) || mondayOf(from) !== from) return null;
  if (now < from + (STRETCH_DAYS + OWN_CHAT_DAYS) * DAY_MS || now >= from + STRETCH_LAST_DAY * DAY_MS) return null;
  const { ctx, made } = countCalls(plain, callsBefore);
  const spent = () => made() >= MAX_CALLS;
  if (spent()) return { cut: true };
  const { tags, cut } = await firstTags(ctx, { from, to: from + STRETCH_DAYS * DAY_MS, bucketOf: () => from }, maxRows, spent);
  if (cut) return { cut: true };
  let ownChat = 0;
  for (const [phone, day] of tags.get(from) ?? []) {
    if (spent()) return { cut: true };
    const userId = await accountOf(ctx, accounts, phone);
    if (userId === null || staff.has(userId)) continue;
    if (await textedTex(ctx, userId, day, day + (OWN_CHAT_DAYS + 1) * DAY_MS)) ownChat += 1;
  }
  return { stretch: { start, ownChat: hidden(ownChat) } };
}

/** The account each number is linked to, null for none: looked up once, by whichever count meets it first. */
export type Accounts = Map<string, Id<"users"> | null>;

async function accountOf(ctx: QueryCtx, accounts: Accounts, phone: string): Promise<Id<"users"> | null> {
  if (!accounts.has(phone)) accounts.set(phone, await linkedUser(ctx, phone));
  return accounts.get(phone) ?? null;
}

/** The days read, `to` left out, and which count a day falls in. */
interface Days {
  from: number;
  to?: number;
  bucketOf: (day: number) => number;
}

/**
 * By count (a week's Monday, or the three weeks' own), each guest's number and the first day in it that a text of theirs
 * made Tex start working, in any chat.
 */
async function firstTags(ctx: QueryCtx, { from, to, bucketOf }: Days, maxRows: number, spent: () => boolean): Promise<{ tags: Map<number, Map<string, number>>; cut: boolean; rowsLeft: number }> {
  const tags = new Map<number, Map<string, number>>();
  const chats = await ctx.db.query("textGroups").order("desc").take(MAX_CHATS + 1);
  let cut = chats.length > MAX_CHATS;
  let left = maxRows;
  for (const chat of chats.slice(0, MAX_CHATS)) {
    // A chat not seen since has no usage since; the simulator's chats are test-only.
    if (chat.lastSeenAt < from || chat.staging === true) continue;
    if (spent()) return { tags, cut: true, rowsLeft: left };
    const rows = await ctx.db
      .query("textGroupUsage")
      .withIndex("by_group_day_who", (q) => {
        const since = q.eq("groupId", chat._id).gte("day", dayKey(from));
        return to === undefined ? since : since.lt("day", dayKey(to));
      })
      .take(left + 1);
    if (rows.length > left) cut = true;
    const read = rows.slice(0, left);
    left -= read.length;
    for (const row of read) {
      const phone = row.who.startsWith(GUEST) ? row.who.slice(GUEST.length) : "";
      if (phone === "" || isFictionalPhone(phone)) continue;
      const day = Date.parse(`${row.day}T00:00:00Z`);
      const seen = tags.get(bucketOf(day)) ?? new Map<string, number>();
      seen.set(phone, Math.min(day, seen.get(phone) ?? day));
      tags.set(bucketOf(day), seen);
    }
  }
  return { tags, cut, rowsLeft: left };
}

/** Whether the person texted Tex 1:1 in `[from, to)`: a turn in their own personal workspace. */
async function textedTex(ctx: QueryCtx, userId: Id<"users">, from: number, to: number): Promise<boolean> {
  const workspaceId = await personalWorkspaceOf(ctx, userId);
  if (workspaceId === null) return false;
  const turns = ctx.db
    .query("agentTurnMarks")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId).gte("at", from).lt("at", to));
  for await (const turn of turns) if (isOwnText(turn)) return true;
  return false;
}

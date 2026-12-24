/**
 * Group-chat guests who start their own chat with Tex, counted by week (@supa SUPA-348; approved by the CTO and the
 * DevOps lead, 2026-12-24; `docs/decisions/data-and-metrics/usage-source.md`).
 *
 * A guest who tags Tex in a group is recorded by number, in `textGroupUsage`, in the control plane only. Whether they
 * then texted Tex themselves is in `agentTurnMarks`, by their account. This joins the two here, so the number never
 * leaves: what is answered is a week and two counts, and a count under `MIN_GUESTS`, zero included, is answered as
 * null, so a week of one or two people is never told apart from a week of none.
 *
 * Nothing new is stored: it is worked out each time the usage run asks, and the run asks only while its sheet exists.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { personalWorkspaceOf } from "../textLinks";
import { staffUserIds } from "./staffAccounts";
import { isFictionalPhone } from "./testAccounts";
import { linkedUser } from "./textGroupAccounts";
import { dayKey } from "./usage";

const DAY_MS = 86_400_000;
/** The fewest people a count may name. */
export const MIN_GUESTS = 5;
/** This week and the three before: every day of them, and the days after, is inside the 30 days turn marks are kept. */
export const GUEST_WEEKS = 4;
/** A guest has the day they first tagged Tex that week and this many after it to text Tex themselves. */
export const OWN_CHAT_DAYS = 7;
/** Most guest rows read for one day; past it the export says it was cut. */
const MAX_ROWS_PER_DAY = 2000;
/** `textGroupUsage.who` for a guest's number (`textGroupUsage.ts` `usageWho`): `phone:` up to, not including, `phone;`. */
const GUEST_FROM = "phone:";
const GUEST_TO = "phone;";

export interface GuestWeek {
  /** The week's Monday, UTC. */
  week: string;
  /** Different guests who tagged Tex in a group that week; null when under `MIN_GUESTS`. */
  guests: number | null;
  /** Of them, who texted Tex 1:1 within `OWN_CHAT_DAYS` days; null when under `MIN_GUESTS`. */
  ownChat: number | null;
  /** True once every guest of the week has had their days in full. */
  final: boolean;
}

/** A person's own 1:1 text to Tex: a group's turn runs on its sponsor's grant, so it can't say who texted. */
export function isOwnText(turn: Pick<Doc<"agentTurnMarks">, "client" | "kind">): boolean {
  return turn.client === "texts" && (turn.kind === undefined || turn.kind === "one");
}

const hidden = (count: number): number | null => (count < MIN_GUESTS ? null : count);

/** The Monday (UTC, ms) of the week `at` falls in. */
function mondayOf(at: number): number {
  const day = Math.floor(at / DAY_MS) * DAY_MS;
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

/** The last `GUEST_WEEKS` weeks' counts, oldest first, staff, test and synthetic people left out. */
export async function guestOwnChatWeeks(ctx: QueryCtx, now: number): Promise<{ weeks: GuestWeek[]; cut: boolean }> {
  const staff = await staffUserIds(ctx);
  const accounts = new Map<string, Id<"users"> | null>();
  const accountOf = async (phone: string) => {
    if (!accounts.has(phone)) accounts.set(phone, await linkedUser(ctx, phone));
    return accounts.get(phone) ?? null;
  };
  let cut = false;
  const weeks: GuestWeek[] = [];
  for (let back = GUEST_WEEKS - 1; back >= 0; back -= 1) {
    const monday = mondayOf(now) - back * 7 * DAY_MS;
    // Each guest's first tag of the week: the days are read in order, so the first one seen stays.
    const firstTag = new Map<string, number>();
    for (let day = monday; day < monday + 7 * DAY_MS && day <= now; day += DAY_MS) {
      const rows = await ctx.db
        .query("textGroupUsage")
        .withIndex("by_day_who", (q) => q.eq("day", dayKey(day)).gte("who", GUEST_FROM).lt("who", GUEST_TO))
        .take(MAX_ROWS_PER_DAY + 1);
      if (rows.length > MAX_ROWS_PER_DAY) cut = true;
      for (const row of rows.slice(0, MAX_ROWS_PER_DAY)) {
        const phone = row.who.slice(GUEST_FROM.length);
        if (!isFictionalPhone(phone) && !firstTag.has(phone)) firstTag.set(phone, day);
      }
    }
    let guests = 0;
    let ownChat = 0;
    for (const [phone, day] of firstTag) {
      const userId = await accountOf(phone);
      if (userId !== null && staff.has(userId)) continue;
      guests += 1;
      if (userId !== null && (await textedTex(ctx, userId, day, day + (OWN_CHAT_DAYS + 1) * DAY_MS))) ownChat += 1;
    }
    weeks.push({ week: dayKey(monday), guests: hidden(guests), ownChat: hidden(ownChat), final: now >= monday + (7 + OWN_CHAT_DAYS) * DAY_MS });
  }
  return { weeks, cut };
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

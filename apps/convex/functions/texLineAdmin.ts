/**
 * STAFF SWITCHING A TEX CHAT BETWEEN PRODUCTION AND STAGING: the control plane's two answers
 * (`packages/shared/src/texContract/lineRoutes.cjs`; Sayo, 2026-12-01).
 *
 * The switch itself is Tex's (its route table, roster, audit and the notice a chat gets). The console's People page
 * needs two things only the control plane knows:
 *
 *   - `myStaffHandle`: who the signed-in caller is, for Tex's audit, answered only when they are staff (the same
 *     `requireAdmin` as every console query) and only about the caller. Tex's Worker asks it with the bearer the
 *     console sent, on every call; anyone else gets null, never an error that says why.
 *   - `personTexGroups`: the group chats Tex knows a person is in, by key and name, so a switch can name one. Staff
 *     only. A chat's members are never kept here (`textGroups`), so "in" is the reach the chat was last worked out for,
 *     its home's people, and its sponsor: a hint, as everywhere else, and Tex's member check decides the switch.
 */

import { v } from "convex/values";
import { query } from "../_generated/server";
import { requireAdmin } from "./lib/admin";
import { toConvexError } from "./lib/adminFns/errors";
import { personalWorkspaceOf } from "./lib/faces/people";

/** The most group chats read for one person; a console list, not a census. */
export const MAX_GROUPS_READ = 1_000;
/** The most shown for one person. */
export const MAX_GROUPS_SHOWN = 50;

export const myStaffHandle = query({
  args: {},
  returns: v.union(v.null(), v.object({ userId: v.string(), handle: v.string() })),
  handler: async (ctx) => {
    let actor;
    try {
      actor = await requireAdmin(ctx);
    } catch {
      return null;
    }
    const personal = await personalWorkspaceOf(ctx, actor.userId);
    return { userId: actor.userId, handle: personal?.slug ?? "" };
  },
});

export const personTexGroupValidator = v.object({ groupKey: v.string(), name: v.union(v.string(), v.null()), lastSeenAt: v.number() });

export const personTexGroups = query({
  args: { userId: v.id("users") },
  returns: v.object({ groups: v.array(personTexGroupValidator), truncated: v.boolean() }),
  handler: async (ctx, { userId }) => {
    try {
      await requireAdmin(ctx);
    } catch (error) {
      throw toConvexError(error);
    }
    const rows = await ctx.db.query("textGroups").order("desc").take(MAX_GROUPS_READ);
    const theirs = rows.filter((row) => row.reachPeople?.includes(userId) || row.homeUsers?.includes(userId) || row.sponsorId === userId || row.boundBy === userId).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    return {
      groups: theirs.slice(0, MAX_GROUPS_SHOWN).map((row) => ({ groupKey: row.groupKey, name: typeof row.chatName === "string" && row.chatName.trim() !== "" ? row.chatName.trim().slice(0, 120) : null, lastSeenAt: row.lastSeenAt })),
      truncated: rows.length === MAX_GROUPS_READ || theirs.length > MAX_GROUPS_SHOWN,
    };
  },
});

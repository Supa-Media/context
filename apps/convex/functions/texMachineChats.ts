/**
 * The computers once lent to a Tex group chat (docs/decisions/app-and-console/one-kind-of-bot.md). Nothing lends one
 * any more (SUPA-367, Seyi, 2026-12-24): a group's long work runs in Tex's cloud. What is left: an owner takes theirs
 * back, revoking a computer takes every row with it (`revokeMachineAs`), and a run that began on one before lending
 * ended can still be found, to be read, messaged or stopped. The rows stay until the owner says to empty the table.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { recordAudit } from "./lib/audit";
import { resolveLiveGrant, texChatIdOf } from "./lib/controlPlane/liveGrants";
import { internalMutation } from "./lib/rowWatch/mutations";
import { CHAT_GROUP_KEY_PATTERN, TEX_MACHINE_CHAT_LIMIT } from "./lib/texMachineRules";
import { texMachineRefusal } from "./texMachines";
import { TEXTS_GROUP_CLIENT_ID } from "./textGroups";

/** The chat's people, or `null` when no chat has this key. A key that is not even well formed names no chat. */
async function chatPeopleFor(ctx: QueryCtx, groupKey: string): Promise<Id<"users">[] | null> {
  if (!CHAT_GROUP_KEY_PATTERN.test(groupKey)) return null;
  const chat = await ctx.db
    .query("textGroups")
    .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
    .unique();
  if (chat === null) return null;
  return chat.homeUsers ?? [];
}

/** Take a machine back out of a chat. Only the machine's owner may. Idempotent: a chat it is not in detaches nothing. */
async function detachMachineFromChat(
  ctx: MutationCtx,
  args: { userId: Id<"users">; machineId: Id<"texMachines">; groupKey: string },
): Promise<{ detached: boolean }> {
  const machine = await ctx.db.get(args.machineId);
  if (machine === null || machine.ownerId !== args.userId) throw texMachineRefusal("MACHINE_NOT_FOUND");
  const rows = await ctx.db
    .query("texMachineChats")
    .withIndex("by_machine", (q) => q.eq("machineId", machine._id))
    .collect();
  const matching = rows.filter((row) => row.groupKey === args.groupKey);
  for (const row of matching) await ctx.db.delete(row._id);
  if (matching.length === 0) return { detached: false };
  await recordAudit(ctx, {
    workspaceId: machine.workspaceId,
    actorUserId: args.userId,
    action: "tex_machine.detached",
    details: { os: machine.os },
  });
  return { detached: true };
}

export const detachTexMachineFromChat = internalMutation({
  args: { userId: v.id("users"), machineId: v.id("texMachines"), groupKey: v.string() },
  returns: v.object({ detached: v.boolean() }),
  handler: async (ctx, args): Promise<{ detached: boolean }> => {
    return await detachMachineFromChat(ctx, args);
  },
});

/** The gateway's detach, for ids it passes as text. */
export const detachTexMachineFromChatAs = internalMutation({
  args: { userId: v.string(), machineId: v.string(), groupKey: v.string() },
  handler: async (ctx, args): Promise<{ detached: boolean }> => {
    const userId = ctx.db.normalizeId("users", args.userId);
    const machineId = ctx.db.normalizeId("texMachines", args.machineId);
    if (userId === null || machineId === null) throw texMachineRefusal("MACHINE_NOT_FOUND");
    return await detachMachineFromChat(ctx, { userId, machineId, groupKey: args.groupKey });
  },
});

/** One machine lent to a chat, as the gateway is told it: nothing about the chat itself. */
const lentMachine = v.object({ machineId: v.id("texMachines"), workspaceId: v.id("workspaces"), ownerId: v.id("users") });

/**
 * The machines lent to a chat before lending ended: each one still active, whose owner is still one of the chat's
 * people. Empty for a chat that does not exist, and for anyone who is not one of its people: a chat's key is an
 * address, never a credential (Patrick, 2026-11-30, the group and 1:1 join review). Exported for the census and tests:
 * the gateway asks `texMachinesForGrant`, which takes both from the grant.
 */
export async function machinesLentTo(
  ctx: QueryCtx,
  rawUserId: string,
  groupKey: string,
): Promise<{ machineId: Id<"texMachines">; workspaceId: Id<"workspaces">; ownerId: Id<"users"> }[]> {
  const userId = ctx.db.normalizeId("users", rawUserId);
  if (userId === null) return [];
  const people = await chatPeopleFor(ctx, groupKey);
  if (people === null || !people.includes(userId)) return [];
  const rows = await ctx.db
    .query("texMachineChats")
    .withIndex("by_group", (q) => q.eq("groupKey", groupKey))
    .take(TEX_MACHINE_CHAT_LIMIT);
  const lent: { machineId: Id<"texMachines">; workspaceId: Id<"workspaces">; ownerId: Id<"users"> }[] = [];
  for (const row of rows) {
    const machine = await ctx.db.get(row.machineId);
    if (machine === null || machine.status !== "active" || machine.mailOnly === true || !people.includes(machine.ownerId)) continue;
    lent.push({ machineId: machine._id, workspaceId: machine.workspaceId, ownerId: machine.ownerId });
  }
  return lent;
}

/**
 * The machines lent to the chat a live group chat grant belongs to, asked by that grant's token hash (Patrick,
 * 2026-11-30: "pass the grant hash, resolve it in Convex"). The chat's key and its person both come from the grant,
 * never from the caller, so no gateway path can name another chat's key here. Any other grant, or none, lists nothing.
 *
 * Only for a run already going on one: a caller has to say so (`started: true`), and anything else lists nothing, so
 * no new work can find a computer this way.
 */
export const texMachinesForGrant = internalQuery({
  args: { hashedAccessToken: v.string(), started: v.optional(v.boolean()) },
  returns: v.array(lentMachine),
  handler: async (ctx, args) => {
    if (args.started !== true) return [];
    const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
    if (live === null || live.grant.clientId !== TEXTS_GROUP_CLIENT_ID) return [];
    const groupKey = await texChatIdOf(ctx, live);
    if (groupKey === null) return [];
    return await machinesLentTo(ctx, live.grant.userId, groupKey);
  },
});

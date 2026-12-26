/**
 * A person's own computer lent to a Tex group chat they are in
 * (docs/decisions/texting-assistant.md). A group's grant reaches only
 * its shared workspace, so a computer in its owner's personal workspace is
 * reached through this lending: only its own owner lends it, only while they
 * are one of the chat's people, and revoking the computer takes every lending
 * with it (`revokeMachineAs`).
 *
 * Lending ends behind `tex.no-group-lending` (SUPA-367): with the flag on for a person, their computers are lent to no
 * chat and their asks reach no lent computer. Decided here and nowhere else, and the rows stay, so turning the flag off
 * brings back what was lent.
 */

import { v } from "convex/values";
import { NO_GROUP_LENDING_FLAG } from "@context/shared/src/texContract/computerTool.cjs";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { recordAudit } from "./lib/audit";
import { resolveLiveGrant, texChatIdOf } from "./lib/controlPlane/liveGrants";
import { flagOnFor } from "./lib/featureFlags";
import { internalMutation } from "./lib/rowWatch/mutations";
import { CHAT_GROUP_KEY_PATTERN, TEX_MACHINE_CHAT_LIMIT } from "./lib/texMachineRules";
import { texMachineRefusal } from "./texMachines";
import { handleFor } from "./texPage";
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

/**
 * Lend a machine to a chat. Only the machine's owner may, and only when the owner is one of the chat's people. Lending
 * the same machine to the same chat again returns the existing row unchanged.
 */
async function attachMachineToChat(
  ctx: MutationCtx,
  args: { userId: Id<"users">; machineId: Id<"texMachines">; groupKey: string },
): Promise<{ attached: true; workspaceId: Id<"workspaces"> }> {
  const machine = await ctx.db.get(args.machineId);
  if (machine === null || machine.status !== "active" || machine.mailOnly === true || machine.ownerId !== args.userId) {
    throw texMachineRefusal("MACHINE_NOT_FOUND");
  }
  if (await flagOnFor(ctx, args.userId, NO_GROUP_LENDING_FLAG)) throw texMachineRefusal("LENDING_OFF");
  const people = await chatPeopleFor(ctx, args.groupKey);
  if (people === null || !people.includes(args.userId)) throw texMachineRefusal("CHAT_NOT_FOUND");

  const lentHere = await ctx.db
    .query("texMachineChats")
    .withIndex("by_machine", (q) => q.eq("machineId", machine._id))
    .collect();
  if (lentHere.some((row) => row.groupKey === args.groupKey)) {
    return { attached: true, workspaceId: machine.workspaceId };
  }
  const attachedToChat = await ctx.db
    .query("texMachineChats")
    .withIndex("by_group", (q) => q.eq("groupKey", args.groupKey))
    .take(TEX_MACHINE_CHAT_LIMIT);
  if (attachedToChat.length >= TEX_MACHINE_CHAT_LIMIT) throw texMachineRefusal("TOO_MANY_MACHINES");

  await ctx.db.insert("texMachineChats", {
    groupKey: args.groupKey,
    machineId: machine._id,
    workspaceId: machine.workspaceId,
    ownerId: args.userId,
    createdAt: Date.now(),
  });
  await recordAudit(ctx, {
    workspaceId: machine.workspaceId,
    actorUserId: args.userId,
    action: "tex_machine.attached",
    details: { os: machine.os },
  });
  return { attached: true, workspaceId: machine.workspaceId };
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

export const attachTexMachineToChat = internalMutation({
  args: { userId: v.id("users"), machineId: v.id("texMachines"), groupKey: v.string() },
  returns: v.object({ attached: v.literal(true), workspaceId: v.id("workspaces") }),
  handler: async (ctx, args): Promise<{ attached: true; workspaceId: Id<"workspaces"> }> => {
    return await attachMachineToChat(ctx, args);
  },
});

export const detachTexMachineFromChat = internalMutation({
  args: { userId: v.id("users"), machineId: v.id("texMachines"), groupKey: v.string() },
  returns: v.object({ detached: v.boolean() }),
  handler: async (ctx, args): Promise<{ detached: boolean }> => {
    return await detachMachineFromChat(ctx, args);
  },
});

/** The gateway's attach, for ids it passes as text: a malformed id is the same refusal as an unknown one. */
export const attachTexMachineToChatAs = internalMutation({
  args: { userId: v.string(), machineId: v.string(), groupKey: v.string() },
  handler: async (ctx, args): Promise<{ attached: true; workspaceId: Id<"workspaces"> }> => {
    const userId = ctx.db.normalizeId("users", args.userId);
    const machineId = ctx.db.normalizeId("texMachines", args.machineId);
    if (userId === null || machineId === null) throw texMachineRefusal("MACHINE_NOT_FOUND");
    return await attachMachineToChat(ctx, { userId, machineId, groupKey: args.groupKey });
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
 * The machines a chat may run jobs on: each lent machine that is still active, whose owner is still one of the chat's
 * people. Empty for a chat that does not exist, and for anyone who is not one of its people: a chat's key is an
 * address, never a credential (Patrick, 2026-11-30, the group and 1:1 join review). Exported for tests only: the
 * gateway asks `texMachinesForGrant`, which takes both from the grant.
 *
 * With `tex.no-group-lending` on for the person asking, or for a computer's owner, that computer is not listed. Either
 * is enough: neither may run a group's work on a computer, whoever the other is. `started` leaves the flag out, for a
 * run that began before it was turned on.
 */
export async function machinesLentTo(
  ctx: QueryCtx,
  rawUserId: string,
  groupKey: string,
  { started = false }: { started?: boolean } = {},
): Promise<{ machineId: Id<"texMachines">; workspaceId: Id<"workspaces">; ownerId: Id<"users"> }[]> {
  const userId = ctx.db.normalizeId("users", rawUserId);
  if (userId === null) return [];
  const people = await chatPeopleFor(ctx, groupKey);
  if (people === null || !people.includes(userId)) return [];
  const ended = new Map<Id<"users">, boolean>();
  const lendingEnded = async (person: Id<"users">): Promise<boolean> => {
    if (started) return false;
    const known = ended.get(person) ?? (await flagOnFor(ctx, person, NO_GROUP_LENDING_FLAG));
    ended.set(person, known);
    return known;
  };
  if (await lendingEnded(userId)) return [];
  const rows = await ctx.db
    .query("texMachineChats")
    .withIndex("by_group", (q) => q.eq("groupKey", groupKey))
    .take(TEX_MACHINE_CHAT_LIMIT);
  const lent: { machineId: Id<"texMachines">; workspaceId: Id<"workspaces">; ownerId: Id<"users"> }[] = [];
  for (const row of rows) {
    const machine = await ctx.db.get(row.machineId);
    if (machine === null || machine.status !== "active" || machine.mailOnly === true || !people.includes(machine.ownerId)) continue;
    if (await lendingEnded(machine.ownerId)) continue;
    lent.push({ machineId: machine._id, workspaceId: machine.workspaceId, ownerId: machine.ownerId });
  }
  return lent;
}

/**
 * The machines lent to the chat a live group chat grant belongs to, asked by that grant's token hash (Patrick,
 * 2026-11-30: "pass the grant hash, resolve it in Convex"). The chat's key and its person both come from the grant,
 * never from the caller, so no gateway path can name another chat's key here. Any other grant, or none, lists nothing.
 *
 * `started: true` is asked only to read, stop or message a run (`machines/reach.js`), so a part under way when lending
 * ended is finished or stopped, and not left running on somebody's computer while its job starts again in the cloud.
 */
export const texMachinesForGrant = internalQuery({
  args: { hashedAccessToken: v.string(), started: v.optional(v.boolean()) },
  returns: v.array(lentMachine),
  handler: async (ctx, args) => {
    const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
    if (live === null || live.grant.clientId !== TEXTS_GROUP_CLIENT_ID) return [];
    const groupKey = await texChatIdOf(ctx, live);
    if (groupKey === null) return [];
    return await machinesLentTo(ctx, live.grant.userId, groupKey, { started: args.started === true });
  },
});

/**
 * The people of a chat, with their ids and handles, for its own member choosing who may use their computer there
 * ("Ava and Bo, not the rest"): a rule names people by id. Null unless `userId` is one of the chat's people.
 */
export const chatPeopleAs = internalQuery({
  args: { userId: v.string(), groupKey: v.string() },
  handler: async (ctx, args): Promise<{ userId: Id<"users">; handle: string }[] | null> => {
    const userId = ctx.db.normalizeId("users", args.userId);
    if (userId === null) return null;
    const people = await chatPeopleFor(ctx, args.groupKey);
    if (people === null || !people.includes(userId)) return null;
    return await Promise.all(people.slice(0, 64).map(async (id) => ({ userId: id, handle: await handleFor(ctx, id) })));
  },
});

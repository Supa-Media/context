/**
 * What a mutation's access writes amount to, decided in its own transaction (`./record.ts` says why).
 *
 * For each object a write changed, by that object's switch (`workspaceObjectHomes.access`):
 *
 * - `convex` (or no record): nothing. Convex decides and the object holds no copy yet.
 * - `dual`: one outbox entry naming the tables that changed, and a push scheduled (`functions/accessObjectPush.ts`),
 *   which sends those tables whole, as Convex holds them when it runs. A write that rolls back takes its entry with it.
 * - `object`: the object decides. A write to a table it is the authority for (members, invites, connections) is
 *   refused with `workspace_switched` unless it is a write behind the object (`writeBehind`), so a Convex writer that
 *   was never moved over cannot quietly become a second answer. The exception is a join or an invitation (`adds.ts`),
 *   which only lets someone in: it is queued as `adds`, and the push puts those rows in the object. A copy table (reach, sharedToMe) is still pushed:
 *   its authority may be a workspace still on `dual`.
 */

import { ConvexError } from "convex/values";
import { foldCovers } from "./fold";
import { addsOf } from "./adds";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { personalWorkspaceOf } from "../faces/people";
import { resolveAddressedUser } from "../identities";
import { accessHomeOf, type AccessScope } from "../accessObjects/home";
import { workspacesNamingAddress } from "../accessObjects/grantFacts";
import { accountsForEmail, confirmedEmailsOf } from "../signInEmails";
import { AUTHORITY_TABLES, targetsOf, type AccessWrite, type ObjectTable } from "./record";

export const WORKSPACE_SWITCHED = "workspace_switched";

/** Which switch decides a table: a workspace's own for members and invites, its person's for the rest. */
export const scopeOf = (table: ObjectTable): AccessScope => (table === "members" || table === "invites" || table === "grantFacts" ? "workspace" : "person");

/** The object each person's tables live in: their personal workspace's. `null` for an account without one. */
async function personObject(
  ctx: MutationCtx,
  userId: Id<"users">,
  cache: Map<string, Id<"workspaces"> | null>,
): Promise<Id<"workspaces"> | null> {
  if (!cache.has(userId)) cache.set(userId, (await personalWorkspaceOf(ctx, userId))?._id ?? null);
  return cache.get(userId) ?? null;
}

/** The most holders one grant's change sends reach to: a workspace's members, or one group's. */
export const HOLDERS_CAP = 500;

/**
 * Who holds a name a grant gives by group or as every member: the group's members, or the workspace's. Past
 * `HOLDERS_CAP` the rest are said in the log, by count alone, and caught up by the next copy.
 */
async function holdersOf(ctx: MutationCtx, workspaceId: Id<"workspaces">, groupId: Id<"workspaceGroups"> | null): Promise<Id<"users">[]> {
  const rows =
    groupId === null
      ? await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).take(HOLDERS_CAP + 1)
      : await ctx.db.query("workspaceGroupMembers").withIndex("by_group", (q) => q.eq("groupId", groupId)).take(HOLDERS_CAP + 1);
  if (rows.length > HOLDERS_CAP) console.log(JSON.stringify({ event: "access_reach_holders_capped", cap: HOLDERS_CAP }));
  return rows.slice(0, HOLDERS_CAP).map((row) => row.userId);
}

/** The objects a mutation's writes changed, each with the tables that changed in it. */
export async function objectsChanged(
  ctx: MutationCtx,
  writes: readonly AccessWrite[],
): Promise<Map<Id<"workspaces">, Set<ObjectTable>>> {
  const changed = new Map<Id<"workspaces">, Set<ObjectTable>>();
  const persons = new Map<string, Id<"workspaces"> | null>();
  // Read once a mutation, however many of its writes name the same members or group.
  const holders = new Map<string, Id<"users">[]>();
  const add = (workspaceId: Id<"workspaces"> | null, table: ObjectTable) => {
    if (workspaceId === null) return;
    let tables = changed.get(workspaceId);
    if (tables === undefined) changed.set(workspaceId, (tables = new Set()));
    tables.add(table);
  };
  for (const write of writes) {
    for (const target of targetsOf(write)) {
      if (target.kind === "workspace") add(target.workspaceId, target.table);
      else if (target.kind === "person") add(await personObject(ctx, target.userId, persons), target.table);
      else if (target.kind === "address") {
        const naming = await workspacesNamingAddress(ctx, target.email);
        for (const workspaceId of naming) add(workspaceId, "grantFacts");
        // An address two accounts hold is nobody's, so a write to one can change what it gives the other.
        const holders = naming.length === 0 ? [] : new Set([target.userId, ...(await accountsForEmail(ctx, target.email))]);
        for (const userId of holders) add(await personObject(ctx, userId, persons), "reach");
      } else if (target.kind === "holders") {
        const key = target.groupId ?? target.workspaceId;
        let held = holders.get(key);
        if (held === undefined) holders.set(key, (held = await holdersOf(ctx, target.workspaceId, target.groupId)));
        for (const userId of held) add(await personObject(ctx, userId, persons), target.table);
      } else if (target.recipientKind === "name" || target.recipientKind === "email") {
        const userId = await resolveAddressedUser(ctx, { kind: target.recipientKind, value: target.recipient });
        if (userId !== null) add(await personObject(ctx, userId, persons), target.table);
      }
    }
  }
  return changed;
}

/**
 * The outbox entries for `writes`, or a refusal, in the caller's transaction. `writeBehind` is a write made after the
 * object already took the change (the gateway's mirror, the copy); it is never refused and never pushed back to that
 * object. A write behind still sends `nodeAccess` holders their reach.
 */
export async function flushAccessWrites(
  ctx: MutationCtx,
  writes: readonly AccessWrite[],
  options: { writeBehind: boolean | "authorityTaken" },
): Promise<void> {
  // `nodeAccess` writes land in copy tables only (`record.ts` `targetsOf`).
  const carried = options.writeBehind === true ? writes.filter((write) => write.table === "nodeAccess") : writes;
  if (carried.length === 0) return;
  // After a take-away the switched objects already hold the change to their authority tables (`accessTakeAway.ts`).
  const taken = options.writeBehind === "authorityTaken";
  // A fold's own membership rows are written here first and taken to the objects by its queue (`fold.ts`).
  const own: AccessWrite[] = [];
  for (const write of carried) if (!(await foldCovers(ctx, write))) own.push(write);
  const changed = await objectsChanged(ctx, own);
  for (const [workspaceId, tables] of changed) {
    const homes = { workspace: await accessHomeOf(ctx.db, workspaceId, "workspace"), person: await accessHomeOf(ctx.db, workspaceId, "person") };
    const sending: ObjectTable[] = [];
    let adds: ReturnType<typeof addsOf> | undefined;
    for (const table of tables) {
      const home = homes[scopeOf(table)];
      if (home === "convex") continue;
      if (home === "object" && AUTHORITY_TABLES.has(table)) {
        if (taken) continue;
        // Joining and invitations are written here first and put in the object row by row (`adds.ts`).
        if (table === "members" || table === "invites") {
          adds ??= addsOf(own, workspaceId);
          if (adds !== null) continue;
        }
        throw new ConvexError({ code: WORKSPACE_SWITCHED });
      }
      sending.push(table);
    }
    const added = adds !== undefined && adds !== null && (adds.userIds.length > 0 || adds.inviteIds.length > 0) ? adds : undefined;
    if (sending.length === 0 && added === undefined) continue;
    await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: sending.sort(), at: Date.now(), ...(added === undefined ? {} : { adds: added }) });
    // The active push checks for new entries in the same transaction that releases its lease.
    const lease = await ctx.db
      .query("accessObjectPushLeases")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (lease === null || lease.until <= Date.now()) {
      await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId });
    }
  }
}

/**
 * The addresses `userId` holds, told as a write to them is. For a sign-in, which the auth library writes in a mutation
 * of its own that is not watched (`../emailCodeSends.ts`).
 */
export async function addressesHeld(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const writes: AccessWrite[] = [];
  for (const email of await confirmedEmailsOf(ctx, userId)) writes.push({ table: "signInEmails", id: "", op: "insert", doc: { userId, email } });
  await flushAccessWrites(ctx, writes, { writeBehind: false });
}

/**
 * Access changes, carried from Convex to the objects while a workspace is on `dual` (`lib/accessHandOff/`; decided by
 * the owner, 2026-11-01: `docs/decisions/identity-and-access/access-in-objects.md`).
 *
 * Every mutation that changes members, invites, groups, connections or shares by name, for an object whose switch is
 * not `convex`, leaves an outbox entry naming the object and its changed tables, and schedules `drain`. One drain at
 * a time holds an object (a lease), so its copies leave in the order they were read. Each round reads those tables
 * whole as Convex holds them now (`accessObjects.ts` `expectedFor`) and writes them whole into the object under one
 * epoch, the read time (`writeTable`): the object keeps a table only from a newer epoch, so a late round never rolls
 * a newer one back. An entry leaves the outbox only after the object took it.
 *
 * A push that fails leaves its entries; the lease is let go and the drain is tried again (`RETRY_MS`), and the
 * minute sweep picks up any object whose entries wait longer than that. While Convex decides (`dual`), a late push
 * lets nobody in: the object's copy is not read for a decision until the switch, which finds nothing waiting here
 * (`accessObjects.ts` `accessOntoObject`, which holds this lease while it copies).
 */

import type { ObjectIdentity } from "./lib/workspaces/aliases";
import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { AccessDoor } from "./lib/accessObjects/door";
import type { AccessTable } from "./lib/accessObjects/expected";
import { objectTableValidator } from "./lib/schema/accessObjectOutbox";
import { accessHomeOf, type AccessScope } from "./lib/accessObjects/home";
import { scopeOf } from "./lib/accessHandOff/flush";
import { AUTHORITY_TABLES } from "./lib/accessHandOff/record";

const homeValidator = v.union(v.literal("convex"), v.literal("dual"), v.literal("object"));
import { doorFor, expectedFor, writeTable } from "./accessObjects";
import { failureOf } from "./lib/workspaceObjects/failures";
import { grantFactsOf, namedValidator } from "./lib/accessObjects/grantFacts";
import { inviteRow, memberRow } from "./lib/accessObjects/expected";
import { isPending } from "./lib/invitations/forCaller";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { objectIdentity } from "./lib/workspaces/aliases";

const addsValidator = v.object({ userIds: v.array(v.string()), inviteIds: v.array(v.string()) });

/** Outbox entries one round takes. */
const ENTRIES_PER_ROUND = 50;
/** Rounds one drain runs before handing on to a fresh one. */
const ROUNDS_PER_DRAIN = 20;
/** How long a drain holds an object; longer than any one round. */
export const LEASE_MS = 2 * 60 * 1000;
/** How soon a failed push is tried again. */
export const RETRY_MS = 30 * 1000;
/** Objects one sweep restarts. */
const SWEEP_LIMIT = 100;

/** Take the object for one drain, or `false` while another holds it. */
export const claim = internalMutation({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, now }) => {
    const held = await ctx.db
      .query("accessObjectPushLeases")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (held !== null && held.until > now) return false;
    if (held === null) await ctx.db.insert("accessObjectPushLeases", { workspaceId, until: now + LEASE_MS });
    else await ctx.db.patch(held._id, { until: now + LEASE_MS });
    return true;
  },
});

/** Let the object go, after a failure. */
export const release = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const held = await ctx.db
      .query("accessObjectPushLeases")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (held !== null) await ctx.db.delete(held._id);
    return null;
  },
});

/** The entries the object took, gone; `true` while more wait (the lease is kept), else the lease goes too. */
export const ack = internalMutation({
  args: { workspaceId: v.id("workspaces"), entryIds: v.array(v.id("accessObjectOutbox")), retryShared: v.optional(v.boolean()), now: v.number(), facts: v.optional(v.array(v.id("workspaces"))) },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, entryIds, now, facts, retryShared }) => {
    // Workspaces whose grant facts did not land with this round: each has its own entry and its own retry.
    for (const owed of facts ?? []) {
      await ctx.db.insert("accessObjectOutbox", { workspaceId: owed, tables: ["grantFacts"], at: now });
      await ctx.scheduler.runAfter(RETRY_MS, internal.functions.accessObjectPush.drain, { workspaceId: owed });
    }
    let retried = false;
    for (const id of entryIds) {
      const entry = await ctx.db.get(id);
      if (entry !== null && entry.workspaceId === workspaceId) {
        if (entry.sharedRetry) retried = true;
        await ctx.db.delete(id);
      }
    }
    const next = await ctx.db
      .query("accessObjectOutbox")
      .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
      .first();
    const held = await ctx.db
      .query("accessObjectPushLeases")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (retryShared) {
      // Keep only the incomplete table outstanding and release the lease.
      // Let the scheduled retry pick it up instead of spinning in this drain.
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], at: now, sharedRetry: retried ? "parked" : "waiting" });
      if (!retried || next !== null) await ctx.scheduler.runAfter(next && !next.sharedRetry ? 0 : RETRY_MS, internal.functions.accessObjectPush.drain, { workspaceId });
    }
    if (next === null || retryShared) {
      if (held !== null) await ctx.db.delete(held._id);
      return false;
    }
    if (held !== null) await ctx.db.patch(held._id, { until: now + LEASE_MS });
    return true;
  },
});

/** The oldest waiting entries for one object, and its switch. */
export const pending = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    entries: v.array(v.object({ id: v.id("accessObjectOutbox"), tables: v.array(objectTableValidator), adds: v.optional(addsValidator) })),
    homes: v.object({ workspace: homeValidator, person: homeValidator }),
  }),
  handler: async (ctx, { workspaceId }) => {
    const entries = await ctx.db
      .query("accessObjectOutbox")
      .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
      .take(ENTRIES_PER_ROUND);
    return {
      entries: entries.map((entry) => ({ id: entry._id, tables: entry.tables, ...(entry.adds === undefined ? {} : { adds: entry.adds }) })),
      homes: { workspace: await accessHomeOf(ctx.db, workspaceId, "workspace"), person: await accessHomeOf(ctx.db, workspaceId, "person") },
    };
  },
});

/** Objects with an entry older than `before`: a drain that failed and was not tried again. */
export const stale = internalQuery({
  args: { before: v.number() },
  returns: v.array(v.id("workspaces")),
  handler: async (ctx, { before }) => {
    const found = new Set<Id<"workspaces">>();
    for await (const entry of ctx.db.query("accessObjectOutbox")) {
      if (entry.sharedRetry === "parked" || entry.at >= before) continue;
      found.add(entry.workspaceId);
      if (found.size >= SWEEP_LIMIT) break;
    }
    return [...found];
  },
});

/**
 * The rows a round of joins and invitations puts in the object, as Convex holds them now: each member still in, each
 * invitation still open, and the invitations no longer open (`gone`). A member no longer in Convex is left alone: a
 * removal reaches the object first, so the object already took it. With `facts`, who those groups and
 * addresses are too (`lib/accessObjects/grantFacts.ts`).
 */
export const addRows = internalQuery({
  args: { workspaceId: v.id("workspaces"), userIds: v.array(v.string()), inviteIds: v.array(v.string()), now: v.number(), facts: v.optional(namedValidator) },
  returns: v.any(),
  handler: async (ctx, { workspaceId, userIds, inviteIds, now, facts }) => {
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) return null;
    const members: unknown[] = [];
    for (const raw of userIds) {
      const userId = ctx.db.normalizeId("users", raw);
      if (userId === null) continue;
      const member = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId))
        .unique();
      const row = member === null ? null : await memberRow(ctx, member, now);
      if (row !== null) members.push(row);
    }
    const invites: unknown[] = [];
    const gone: string[] = [];
    for (const raw of inviteIds) {
      const id = ctx.db.normalizeId("workspaceInvitations", raw);
      const invite = id === null ? null : await ctx.db.get(id);
      if (invite !== null && invite.workspaceId === workspaceId && isPending(invite, now)) invites.push(await inviteRow(invite, now));
      else gone.push(raw);
    }
    return { workspace: objectIdentity(workspace), members, invites, gone, ...(facts === undefined ? {} : { facts: await grantFactsOf(ctx, workspaceId, facts) }) };
  },
});

/** The calls a round of joins and invitations makes on a workspace object: the gateway's own client. */
export interface AddsObject {
  members: { put(rows: unknown[], extra: { workspace: ObjectIdentity }): Promise<unknown> };
  invites: { put(rows: unknown[]): Promise<unknown>; remove(ids: string[], at: number): Promise<unknown> };
  grantFacts: { named(): Promise<unknown>; put(rows: unknown[], at: number): Promise<unknown> };
}
export type OpenAdds = (workspaceId: Id<"workspaces">) => AddsObject | null;

const refusedAnswer = (answer: unknown) => answer === null || typeof answer !== "object" || typeof (answer as { error?: unknown }).error === "string";

/** Put the members who joined and the invitations that changed in the object, as Convex holds them now. */
async function pushAdds(ctx: ActionCtx, workspaceId: Id<"workspaces">, adds: { userIds: string[]; inviteIds: string[] }, open: OpenAdds): Promise<void> {
  const now = Date.now();
  const rows = (await ctx.runQuery(internal.functions.accessObjectPush.addRows, { workspaceId, ...adds, now })) as {
    workspace: ObjectIdentity;
    members: unknown[];
    invites: unknown[];
    gone: string[];
  } | null;
  // The workspace is gone: its deletion took the object's rows first (`accessTakeAway.ts`).
  if (rows === null) return;
  const object = open(workspaceId);
  if (object === null) throw new Error("access push: the object cannot take members yet");
  if (rows.members.length > 0 && refusedAnswer(await object.members.put(rows.members, { workspace: rows.workspace }))) throw new Error("access push: members refused");
  if (rows.invites.length > 0 && refusedAnswer(await object.invites.put(rows.invites))) throw new Error("access push: invites refused");
  if (rows.gone.length > 0 && refusedAnswer(await object.invites.remove(rows.gone, now))) throw new Error("access push: invites refused");
}

/** Send a workspace's object who the groups and addresses on its rows are, as Convex has them now. */
async function pushFacts(ctx: ActionCtx, workspaceId: Id<"workspaces">, open: OpenAdds): Promise<void> {
  const object = open(workspaceId);
  if (object === null) throw new Error("access push: the object cannot take grant facts yet");
  const readAt = Date.now();
  const facts = (await object.grantFacts.named()) as Infer<typeof namedValidator>;
  if (refusedAnswer(facts)) throw new Error("access push: the object cannot say who its rows name");
  const read = (await ctx.runQuery(internal.functions.accessObjectPush.addRows, { workspaceId, userIds: [], inviteIds: [], now: readAt, facts })) as { facts: unknown[] } | null;
  if (read === null) return;
  if (refusedAnswer(await object.grantFacts.put(read.facts, readAt))) throw new Error("access push: grant facts refused");
}

/** Before a person's reach is sent: the facts of each workspace they are in, whose rows may name an address of theirs. Answers those that failed. */
async function pushFactsNaming(ctx: ActionCtx, naming: readonly Id<"workspaces">[], open: OpenAdds): Promise<Id<"workspaces">[]> {
  const failed: Id<"workspaces">[] = [];
  for (const workspaceId of naming) {
    try {
      await pushFacts(ctx, workspaceId, open);
    } catch (error) {
      console.warn(JSON.stringify({ event: "grant_facts_push_failed", ...failureOf(error) }));
      failed.push(workspaceId);
    }
  }
  return failed;
}

export type PushDoor = (workspaceId: Id<"workspaces">, scope: AccessScope) => AccessDoor | null;

const defaultDoor: (ctx: ActionCtx) => PushDoor = (ctx) => (workspaceId, scope) => {
  const door = doorFor(ctx, workspaceId, scope);
  return typeof door === "string" ? null : door;
};

/**
 * One drain over `workspaceId`'s entries: each round sends the tables they name, whole, then acknowledges them.
 * `"done"` when the outbox is empty, `"more"` when a fresh drain should carry on, `"busy"` when another holds it,
 * `"failed"` when the object could not take a round (the entries stay).
 */
export async function drainOnce(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  openDoor: PushDoor = defaultDoor(ctx),
  openAdds: OpenAdds = (id) => consoleWorkspaceClient(ctx, id, { caller: "accessObjectPush" }) as unknown as AddsObject | null,
): Promise<"done" | "more" | "busy" | "failed"> {
  if (!(await ctx.runMutation(internal.functions.accessObjectPush.claim, { workspaceId, now: Date.now() }))) return "busy";
  try {
    for (let round = 0; round < ROUNDS_PER_DRAIN; round += 1) {
      const { entries, homes } = await ctx.runQuery(internal.functions.accessObjectPush.pending, { workspaceId });
      // Even an empty batch must reach ack: a write may have joined this push since pending.
      // A table whose switch went back to `convex` holds no copy to keep current; the copy rewrites it whole if armed again.
      // At `object` the object is the authority for its own tables: only copies are ever sent there.
      const sendable = (table: AccessTable) => {
        const home = homes[scopeOf(table)];
        return home === "dual" || (home === "object" && !AUTHORITY_TABLES.has(table));
      };
      const adds = { userIds: [...new Set(entries.flatMap((entry) => entry.adds?.userIds ?? []))].sort(), inviteIds: [...new Set(entries.flatMap((entry) => entry.adds?.inviteIds ?? []))].sort() };
      // Back on `dual`, the object holds a copy again: joins and invitations go as the whole tables.
      const addTables: AccessTable[] = homes.workspace === "dual" ? [...(adds.userIds.length > 0 ? ["members" as const] : []), ...(adds.inviteIds.length > 0 ? ["invites" as const] : [])] : [];
      const named = new Set(entries.flatMap((entry) => entry.tables));
      // A list may name the address of somebody who just joined, so a join sends the facts too.
      const sendFacts = (named.delete("grantFacts") || (homes.workspace === "object" && adds.userIds.length > 0)) && homes.workspace !== "convex";
      const tables = ([...new Set([...named, ...addTables])].sort() as AccessTable[]).filter(sendable);
      let retryShared = false;
      const owed: Id<"workspaces">[] = [];
      for (const scope of ["workspace", "person"] as const) {
        const sending = tables.filter((table) => scopeOf(table) === scope);
        if (sending.length === 0) continue;
        let personId: Id<"users"> | null = null;
        if (scope === "person") {
          const facts = await ctx.runQuery(internal.functions.accessObjectsRows.workspaceFacts, { workspaceId });
          personId = facts?.personId ?? null;
          // Not a personal workspace (or gone): it holds no person tables, and nothing waits on them.
          if (personId === null) continue;
        }
        const epoch = Date.now();
        const expected = await expectedFor(ctx, workspaceId, scope, personId, epoch);
        if (sending.includes("reach")) owed.push(...(await pushFactsNaming(ctx, expected.naming ?? [], openAdds)));
        const door = openDoor(workspaceId, scope);
        if (door === null) throw new Error("access push: the object cannot take access tables yet");
        for (const table of sending) {
          // Never replace the complete listing with a partial snapshot.
          if (table === "sharedToMe" && expected.sharedSkipped) {
            retryShared = true;
            console.warn(JSON.stringify({ event: "access_shared_incomplete", skipped: expected.sharedSkipped }));
            continue;
          }
          await writeTable(door, table, expected.tables[table] ?? [], epoch);
        }
      }
      // At `object`, joins and invitations go row by row (`lib/accessHandOff/adds.ts`); at `convex` nothing holds them.
      if (homes.workspace === "object" && (adds.userIds.length > 0 || adds.inviteIds.length > 0)) await pushAdds(ctx, workspaceId, adds, openAdds);
      if (sendFacts) {
        const rest = tables.length > 0 || adds.userIds.length > 0 || adds.inviteIds.length > 0;
        try {
          await pushFacts(ctx, workspaceId, openAdds);
        } catch (error) {
          // The rest of the round landed: it is acknowledged, and the facts wait in an entry of their own.
          if (!rest) throw error;
          console.warn(JSON.stringify({ event: "grant_facts_push_failed", ...failureOf(error) }));
          owed.push(workspaceId);
        }
      }
      const more = await ctx.runMutation(internal.functions.accessObjectPush.ack, {
        workspaceId,
        retryShared,
        entryIds: entries.map((entry) => entry.id),
        now: Date.now(),
        ...(owed.length > 0 ? { facts: owed } : {}),
      });
      if (!more) return "done";
    }
    await ctx.runMutation(internal.functions.accessObjectPush.release, { workspaceId });
    return "more";
  } catch (error) {
    console.warn(JSON.stringify({ event: "access_push_failed", ...failureOf(error) }));
    await ctx.runMutation(internal.functions.accessObjectPush.release, { workspaceId });
    return "failed";
  }
}

export const drain = internalAction({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const outcome = await drainOnce(ctx, workspaceId);
    if (outcome === "more") await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId });
    if (outcome === "failed") await ctx.scheduler.runAfter(RETRY_MS, internal.functions.accessObjectPush.drain, { workspaceId });
    return null;
  },
});

/** Each minute: every object whose entries waited too long, as when the drain a change scheduled was lost. */
export const sweep = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const waiting = await ctx.runQuery(internal.functions.accessObjectPush.stale, { before: Date.now() - 2 * RETRY_MS });
    for (const workspaceId of waiting) await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId });
    return null;
  },
});

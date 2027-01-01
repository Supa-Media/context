/**
 * `mutation` and `internalMutation`, as every file in this deployment builds them: Convex's own, with the database
 * watched (`./watch.ts`). Import them from here, never from `_generated/server` (a CI test holds every file to it).
 *
 * After the handler returns, a change to who may reach what is sent on to the objects that decide it
 * (`../accessHandOff/flush.ts`), and a workspace whose storage binding changed has the copy its object keeps cleared
 * (`../../workspaceObjectBinding.ts`), both recorded in the same transaction.
 */

import {
  internalMutation as convexInternalMutation,
  mutation as convexMutation,
  type MutationCtx,
} from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { watchDb } from "./watch";
import { flushAccessWrites } from "../accessHandOff/flush";

/**
 * Clears the binding each workspace's object keeps, when this transaction commits. `bindingClearDue` stands until the
 * object has cleared it (a later change names a later time), so a clear that is lost is found by the hourly sweep (`../../workspaceObjectsMove.ts`). A
 * workspace with no row here never had its notes in an object, which then keeps no binding.
 */
async function clearBindings(ctx: MutationCtx, workspaceIds: Set<Id<"workspaces">>): Promise<void> {
  for (const workspaceId of workspaceIds) {
    const home = await ctx.db
      .query("workspaceObjectHomes")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (home === null) continue;
    // `ctx.db` is Convex's own here, so this write is not watched in its turn.
    await ctx.db.patch(home._id, { bindingClearDue: Math.max(Date.now(), (home.bindingClearDue ?? 0) + 1) });
    await ctx.scheduler.runAfter(0, internal.functions.workspaceObjectBinding.clear, { workspaceId });
  }
}

type AnyDefinition = { handler: (ctx: MutationCtx, args: never) => unknown } & Record<string, unknown>;
type Handler = (ctx: MutationCtx, args: never) => unknown;
type WriteBehind = boolean | "authorityTaken";

type WatchOptions = { writeBehind: WriteBehind };

function watched<T>(definition: T, options: WatchOptions = { writeBehind: false }): T {
  const def = (typeof definition === "function" ? { handler: definition as Handler } : definition) as AnyDefinition;
  const handler = def.handler;
  return {
    ...def,
    handler: async (ctx: MutationCtx, args: never) => {
      const watch = watchDb(ctx.db);
      const result = await handler({ ...ctx, db: watch.db }, args);
      await clearBindings(ctx, watch.bindings);
      await flushAccessWrites(ctx, watch.accessWrites, options);
      return result;
    },
  } as T;
}

/** Convex's `mutation`, watched. */
export const mutation = ((definition: unknown) => convexMutation(watched(definition) as never)) as typeof convexMutation;

/** Convex's `internalMutation`, watched. */
export const internalMutation = ((definition: unknown) =>
  convexInternalMutation(watched(definition) as never)) as typeof convexInternalMutation;

/**
 * An `internalMutation` that writes Convex's access tables behind an object that already took the change (the
 * gateway's mirror while a workspace is on `object`; the copy). Its access writes are
 * never refused and never pushed back to the object; `nodeAccess` holders are still sent their reach
 * (`flush.ts`).
 */
export const internalMutationWriteBehind = ((definition: unknown) =>
  convexInternalMutation(watched(definition, { writeBehind: true }) as never)) as typeof convexInternalMutation;

/**
 * An `internalMutation` run after the objects already took a take-away (`functions/accessTakeAway.ts`): its writes to
 * an authority table (members, invites, connections) of a switched scope are written behind and never refused, and
 * every other access write is pushed to its object as usual, so the people whose copies it changes still hear of it.
 */
export const internalMutationAfterTakeAway = ((definition: unknown) =>
  convexInternalMutation(watched(definition, { writeBehind: "authorityTaken" }) as never)) as typeof convexInternalMutation;

// The rest of the builders and contexts, so a file that takes its mutations from here needs one import.
export { action, internalAction, internalQuery, query, type ActionCtx, type MutationCtx, type QueryCtx } from "../../../_generated/server";

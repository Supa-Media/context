/**
 * A person's own grants in one workspace, taken out in one place.
 *
 * Convex takes out its own at once (`removeUserGrants.ts`). Where the workspace's notes live in its object, the object
 * is asked to do the same (`functions/accessMirrorGrants.ts` `drop`).
 *
 * A try is an action, which Convex runs at most once: it can throw, or never run at all. So every try is booked together
 * with a look back at it (`fallback`, given the try's `job`), in one transaction. A scheduled mutation always runs, and
 * it does nothing when the try finished: one that finished has booked whatever comes next.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { notesInObject } from "../nodes/notesHome";
import { removeUserGrantsIn } from "./removeUserGrants";

export type DropArgs = {
  workspaceId: Id<"workspaces">;
  userId: Id<"users">;
  actorUserId: Id<"users">;
  actorRole: "owner" | "editor" | "member";
  /** How many times the object has been asked before this one. */
  tries?: number;
};

/** How long after a try starts it is taken as lost. It is one call on one object, and safe to overlap. */
export const LOST_AFTER_MS = 2 * 60_000;

/** Tries after the first, before it stops and says so in the logs: about a day and a half. */
export const MAX_TRIES = 75;

/** How long to wait before try `tries`: soon at first, then every half hour. */
export const againMs = (tries: number) => [10_000, 60_000, 5 * 60_000][tries - 1] ?? 30 * 60_000;

/** Book the object's drop, `wait` from now, and the look back at it. */
export async function bookDrop(ctx: Pick<MutationCtx, "scheduler">, args: DropArgs, wait = 0): Promise<void> {
  const { actorRole, tries, ...who } = args;
  const job = await ctx.scheduler.runAfter(wait, internal.functions.accessMirrorGrants.drop, args);
  await ctx.scheduler.runAfter(wait + LOST_AFTER_MS, internal.functions.accessMirrorGrants.fallback, { ...who, again: { actorRole, tries: (tries ?? 0) + 1 }, job });
}

/** Out of Convex now, and out of the object where the notes live there. */
export async function takeGrantsOut(ctx: MutationCtx, args: DropArgs): Promise<void> {
  const { workspaceId, userId, actorUserId } = args;
  await removeUserGrantsIn(ctx, { workspaceId, userId, actorUserId });
  if (await notesInObject(ctx.db, workspaceId)) await bookDrop(ctx, args);
}

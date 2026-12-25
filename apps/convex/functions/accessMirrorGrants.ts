/**
 * A removed member's grants, taken out where the workspace's notes live in its object (decided by the owner,
 * 2026-11-02: `docs/decisions/storage-and-credentials/object-row-writes.md`, "Access writes in the object").
 *
 * `accessMirror.apply` copies the object's member removal into Convex. Where the workspace's tree rows live in the
 * object too, the person's grants are the object's to drop (`ws.write.dropGrantee`), and the object's change comes
 * back through the access mirror (`objectAccessMirror.dropGrantee`, which runs `removeUserGrantsIn` here with the same
 * audit row). A mutation cannot call the object, so `apply` schedules `drop` at once.
 *
 * Every answer but an `ok` that dropped some takes the grants out in Convex instead (`fallback`): `NOT_READY` (the
 * object does not judge by its own access yet), a refusal, an object that could not be reached, or one that held
 * none, since Convex may hold a grant the object has not been sent. That write is watched, so the row push carries
 * the access set to the object later. An object that is not ready queues its own drop too (`accessDrop.js`). A grant left behind would still
 * reach someone the owner removed, so no answer leaves the grants where they were.
 *
 * The object has the drop in its own order only once it has answered `ok` or `NOT_READY`, so any other outcome is asked
 * again (`AGAIN_MS`), booked in the same transaction as the cleanup here. Asking twice changes nothing more. It stops
 * when the account is a member again, whose grants are then its own.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { removeUserGrantsIn } from "./lib/grants/removeUserGrants";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";

export type GranteeDropper = {
  write: { dropGrantee: (body: { kind: "user"; id: string; actor: { role: "owner" | "editor" | "member"; userId: string } }) => Promise<unknown> };
};

/** How long after each try the object is asked again: about a day and a half in all. */
export const AGAIN_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 8 * 3_600_000, 24 * 3_600_000];

export type DropArgs = {
  workspaceId: Id<"workspaces">;
  userId: Id<"users">;
  actorUserId: Id<"users">;
  actorRole: "owner" | "editor" | "member";
  /** How many times the object has been asked before this one. */
  tries?: number;
};

/** The object drops the grants; anything but an `ok` that dropped some drops them in Convex. Answers where they were taken out. */
export async function dropInObject(
  ctx: Pick<ActionCtx, "runMutation">,
  args: DropArgs,
  client: GranteeDropper | null,
): Promise<"object" | "convex"> {
  // The remover, as the audit must name the acting identity. An object that refuses their role answers FORBIDDEN, and
  // the Convex fallback takes the grants out under the same name.
  const actor = { role: args.actorRole, userId: args.actorUserId };
  let answer: unknown = null;
  if (client !== null) {
    try {
      answer = await client.write.dropGrantee({ kind: "user", id: args.userId, actor: { role: actor.role, userId: actor.userId } });
    } catch (error) {
      console.warn(JSON.stringify({ event: "drop_grantee_unreached", workspaceId: args.workspaceId, error: error instanceof Error ? error.name : "unknown" }));
    }
  }
  const said = answer as { ok?: unknown; code?: unknown; dropped?: unknown } | null;
  if (said?.ok === true && typeof said.dropped === "number" && said.dropped > 0) return "object";
  await ctx.runMutation(internal.functions.accessMirrorGrants.fallback, {
    workspaceId: args.workspaceId,
    userId: args.userId,
    actorUserId: args.actorUserId,
    ...(client === null || said?.ok === true || said?.code === "NOT_READY" ? {} : { again: { actorRole: args.actorRole, tries: (args.tries ?? 0) + 1 } }),
  });
  return "convex";
}

const roleValidator = v.union(v.literal("owner"), v.literal("editor"), v.literal("member"));
const dropArgs = {
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
  actorUserId: v.id("users"),
  actorRole: roleValidator,
  tries: v.optional(v.number()),
};

export const drop = internalAction({
  args: dropArgs,
  returns: v.union(v.literal("object"), v.literal("convex"), v.literal("member")),
  handler: async (ctx, args): Promise<"object" | "convex" | "member"> => {
    if (args.tries !== undefined && (await ctx.runQuery(internal.functions.contextPlugins.membershipFor, { workspaceId: args.workspaceId, userId: args.userId })) !== null) return "member";
    return await dropInObject(ctx, args, consoleWorkspaceClient(ctx, args.workspaceId, { caller: "accessMirrorGrants" }));
  },
});

/** The grants taken out in Convex, watched, so the row push carries the access set to the object. `again`: the object is asked once more. */
export const fallback = internalMutation({
  args: { workspaceId: v.id("workspaces"), userId: v.id("users"), actorUserId: v.id("users"), again: v.optional(v.object({ actorRole: roleValidator, tries: v.number() })) },
  returns: v.number(),
  handler: async (ctx, { again, ...args }): Promise<number> => {
    const wait = again === undefined ? undefined : AGAIN_MS[again.tries - 1];
    if (again !== undefined && wait !== undefined) await ctx.scheduler.runAfter(wait, internal.functions.accessMirrorGrants.drop, { ...args, ...again });
    else if (again !== undefined) console.error(JSON.stringify({ event: "drop_grantee_gave_up", workspaceId: args.workspaceId, tries: again.tries }));
    return await removeUserGrantsIn(ctx, args);
  },
});

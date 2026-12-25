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
 * again (`lib/grants/takeGrantsOut.ts`), booked in the same transaction as the cleanup here. Asking twice changes nothing
 * more. It stops when the account is a member again, whose grants are then its own. When the tries run out, `drop` is
 * booked once more only to throw, in a transaction of its own, so the error is reported and the cleanup stands.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { removeUserGrantsIn } from "./lib/grants/removeUserGrants";
import { againMs, bookDrop, LOST_AFTER_MS, MAX_TRIES, type DropArgs } from "./lib/grants/takeGrantsOut";
import { getMembership } from "./lib/workspaceAuth";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";

export type GranteeDropper = {
  write: { dropGrantee: (body: { kind: "user"; id: string; actor: { role: "owner" | "editor" | "member"; userId: string } }) => Promise<unknown> };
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

/** What `drop` throws once the tries have run out. Fixed words: error reports carry the message. */
export const OUT_OF_TRIES = "A background job ran out of tries";

export const drop = internalAction({
  args: dropArgs,
  returns: v.union(v.literal("object"), v.literal("convex"), v.literal("member")),
  handler: async (ctx, args): Promise<"object" | "convex" | "member"> => {
    if (args.tries !== undefined && (await ctx.runQuery(internal.functions.contextPlugins.membershipFor, { workspaceId: args.workspaceId, userId: args.userId })) !== null) return "member";
    if (args.tries !== undefined && args.tries > MAX_TRIES) throw new Error(OUT_OF_TRIES);
    return await dropInObject(ctx, args, consoleWorkspaceClient(ctx, args.workspaceId, { caller: "accessMirrorGrants" }));
  },
});

/** The grants taken out in Convex, watched, so the row push carries the access set to the object.
 * `again`: the object is asked once more. `job`: this looks back at that try. One that finished is left alone, and one
 * still waiting or running is looked at again later, with the grants out now and no second try beside it. */
export const fallback = internalMutation({
  args: { workspaceId: v.id("workspaces"), userId: v.id("users"), actorUserId: v.id("users"), again: v.optional(v.object({ actorRole: roleValidator, tries: v.number() })), job: v.optional(v.id("_scheduled_functions")) },
  returns: v.number(),
  handler: async (ctx, { again, job, ...args }): Promise<number> => {
    if (job !== undefined) {
      const state = (await ctx.db.system.get(job))?.state.kind;
      if (state === "success") return 0;
      if ((await getMembership(ctx, args.workspaceId, args.userId)) !== null) return 0;
      if (state === "pending" || state === "inProgress") {
        await ctx.scheduler.runAfter(LOST_AFTER_MS, internal.functions.accessMirrorGrants.fallback, { ...args, again, job });
        return await removeUserGrantsIn(ctx, args);
      }
    }
    if (again !== undefined && again.tries <= MAX_TRIES) await bookDrop(ctx, { ...args, ...again }, againMs(again.tries));
    else if (again !== undefined) {
      console.error(JSON.stringify({ event: "drop_grantee_gave_up", workspaceId: args.workspaceId, tries: again.tries }));
      await ctx.scheduler.runAfter(0, internal.functions.accessMirrorGrants.drop, { ...args, ...again });
    }
    return await removeUserGrantsIn(ctx, args);
  },
});

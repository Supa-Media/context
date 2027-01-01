/**
 * A removed member's grants, taken out where the workspace's notes live in its object (decided by the owner,
 * 2026-11-02: `docs/decisions/storage-and-credentials/object-row-writes.md`, "Access writes in the object").
 *
 * `accessMirror.apply` copies the object's member removal into Convex. The person's grants are on rows only the object
 * holds (`ws.write.dropGrantee`), and the object keeps the audit line. A mutation cannot call the object, so `apply`
 * schedules `drop` at once. Convex's own old grant rows stopped being read and written here on 2027-01-01.
 *
 * A grant left behind there would still reach someone the owner removed: any answer but `ok` (`NOT_READY`, when the
 * object does not judge by its own access yet, a refusal, an object that could not be reached) is asked again
 * (`lib/grants/takeGrantsOut.ts`). Asking twice changes nothing more. It stops when the account is a member again, whose
 * grants are then its own. When the tries run out, `drop` is booked once more only to throw, so the error is reported.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { againMs, bookDrop, LOST_AFTER_MS, MAX_TRIES, type DropArgs } from "./lib/grants/takeGrantsOut";
import { getMembership } from "./lib/workspaceAuth";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";

export type GranteeDropper = {
  write: { dropGrantee: (body: { kind: "user"; id: string; actor: { role: "owner" | "editor" | "member"; userId: string } }) => Promise<unknown> };
};

/** The object drops the grants. `later`: it did not, and is asked again. `none`: there is no object here to ask. */
export async function dropInObject(
  ctx: Pick<ActionCtx, "runMutation">,
  args: DropArgs,
  client: GranteeDropper | null,
): Promise<"object" | "later" | "none"> {
  if (client === null) return "none";
  try {
    // The remover, as the audit must name the acting identity.
    const said = (await client.write.dropGrantee({ kind: "user", id: args.userId, actor: { role: args.actorRole, userId: args.actorUserId } })) as { ok?: unknown } | null;
    if (said?.ok === true) return "object";
  } catch (error) {
    console.warn(JSON.stringify({ event: "drop_grantee_unreached", workspaceId: args.workspaceId, error: error instanceof Error ? error.name : "unknown" }));
  }
  await ctx.runMutation(internal.functions.accessMirrorGrants.fallback, {
    workspaceId: args.workspaceId,
    userId: args.userId,
    actorUserId: args.actorUserId,
    again: { actorRole: args.actorRole, tries: (args.tries ?? 0) + 1 },
  });
  return "later";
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
  returns: v.union(v.literal("object"), v.literal("later"), v.literal("none"), v.literal("member")),
  handler: async (ctx, args): Promise<"object" | "later" | "none" | "member"> => {
    if (args.tries !== undefined && (await ctx.runQuery(internal.functions.contextPlugins.membershipFor, { workspaceId: args.workspaceId, userId: args.userId })) !== null) return "member";
    if (args.tries !== undefined && args.tries > MAX_TRIES) throw new Error(OUT_OF_TRIES);
    return await dropInObject(ctx, args, consoleWorkspaceClient(ctx, args.workspaceId, { caller: "accessMirrorGrants" }));
  },
});

/** The object is asked once more. `job`: this looks back at that try. One that finished is left alone, and one still
 * waiting or running is looked at again later, with no second try beside it. */
export const fallback = internalMutation({
  args: { workspaceId: v.id("workspaces"), userId: v.id("users"), actorUserId: v.id("users"), again: v.optional(v.object({ actorRole: roleValidator, tries: v.number() })), job: v.optional(v.id("_scheduled_functions")) },
  returns: v.null(),
  handler: async (ctx, { again, job, ...args }): Promise<null> => {
    // Without `again`, one booked before 2027-01-01 that only cleaned Convex's own rows.
    if (again === undefined) return null;
    if (job !== undefined) {
      const state = (await ctx.db.system.get(job))?.state.kind;
      if (state === "success") return null;
      if ((await getMembership(ctx, args.workspaceId, args.userId)) !== null) return null;
      if (state === "pending" || state === "inProgress") {
        await ctx.scheduler.runAfter(LOST_AFTER_MS, internal.functions.accessMirrorGrants.fallback, { ...args, again, job });
        return null;
      }
    }
    if (again.tries <= MAX_TRIES) await bookDrop(ctx, { ...args, ...again }, againMs(again.tries));
    else {
      console.error(JSON.stringify({ event: "drop_grantee_gave_up", workspaceId: args.workspaceId, tries: again.tries }));
      await ctx.scheduler.runAfter(0, internal.functions.accessMirrorGrants.drop, { ...args, ...again });
    }
    return null;
  },
});

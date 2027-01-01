/**
 * Five questions and changes the product has stopped offering. Tests still use them to set somebody up or to ask what a
 * person may reach, through the same rules the product runs: `ask(asUser(t, person), resolveShare, { token })`.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { addGroupMemberAs, createGroupAs } from "../../functions/groups";
import { insertBlock } from "../../functions/lib/blocks";
import { resolveReportTarget } from "../../functions/lib/reports/target";
import { mutation } from "../../functions/lib/rowWatch/mutations";
import { shareStillStands } from "../../functions/lib/shares/standing";
import { requireAuthId } from "../../functions/lib/signedIn";
import { getMembership, requireWorkspaceAccess } from "../../functions/lib/workspaceAuth";
import { MAX_MEMBERS_RETURNED } from "../../functions/lib/workspaces/constants";
import type { TestConvex } from "../fixtures.helpers";

type Caller = Pick<TestConvex, "run">;
type Question<A, R> = (ctx: QueryCtx, args: A) => Promise<R>;

export const ask = async <A, R>(caller: Caller, question: Question<A, R>, args: A): Promise<R> =>
  await caller.run(async (ctx) => await question(ctx as unknown as QueryCtx, args));

/** A change made as the product makes one: watched, so what it takes away or gives is sent on (`rowWatch/mutations.ts`). */
const watched = <A, R>(handler: (ctx: MutationCtx, args: A) => Promise<R>): Question<A, R> => {
  const registered = mutation({ args: {} as never, handler: handler as never }) as unknown as { _handler: (ctx: unknown, args: A) => Promise<R> };
  return async (ctx, args) => await registered._handler(ctx, args);
};

export const createGroup = watched(async (ctx, args: { workspaceId: Id<"workspaces">; label: string }) => await createGroupAs(ctx, await requireAuthId(ctx), args));

export const addGroupMember = watched(async (ctx, args: { workspaceId: Id<"workspaces">; groupId: Id<"workspaceGroups">; userId: Id<"users"> }) =>
  await addGroupMemberAs(ctx, await requireAuthId(ctx), args));

export const blockPerson = watched(async (ctx, args: { via: "share" | "invitation"; token: string }): Promise<null> => {
  const userId = await requireAuthId(ctx);
  const reached = await resolveReportTarget(ctx, userId, { kind: args.via, token: args.token });
  if (reached.personId !== null) await insertBlock(ctx, userId, reached.personId);
  return null;
});

/** The share a token addresses to this caller, by the one rule every reader of a share keeps (`shareStillStands`). */
export async function resolveShare(ctx: QueryCtx, args: { token: string }) {
  const userId = await requireAuthId(ctx);
  const share = await ctx.db.query("noteShares").withIndex("by_token", (q) => q.eq("token", args.token)).unique();
  if (share === null || (await shareStillStands(ctx, share, userId, Date.now())) === null) return null;
  // An unlisted link was sent to nobody, so it names nobody but a member.
  if (share.recipientKind === "anyone" && (await getMembership(ctx, share.workspaceId, userId)) === null) return null;
  return { shareId: share._id, workspaceId: share.workspaceId, entryPath: share.entryPath, sharedBy: share.createdBy, createdAt: share.createdAt };
}

/** One workspace, for its member. Anybody else gets the same refusal as for one that never was. */
export async function getWorkspace(ctx: QueryCtx, args: { workspaceId: Id<"workspaces"> }) {
  const { workspace, membership } = await requireWorkspaceAccess(ctx, args.workspaceId, await requireAuthId(ctx));
  const members = await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id)).take(MAX_MEMBERS_RETURNED);
  return {
    workspaceId: workspace._id,
    slug: workspace.slug,
    displayName: workspace.displayName,
    kind: workspace.kind,
    ...(workspace.localServerHash ? { hosting: "local" as const } : {}),
    structureTemplate: workspace.structureTemplate,
    role: membership.role,
    icon: workspace.icon,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    memberCount: members.length,
  };
}

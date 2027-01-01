import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx, MutationCtx } from "../../../_generated/server";
import { bindingIsManaged } from "../managedEncryptionFns/state";

/** Whether this layout is the one that makes a personal workspace's meetings folder. The trusted binding is the one
 * created for a new empty tree and newly created bucket. Still owed until the folder is there (`firstMeetingsMade`). */
export async function meetingsFolderOwed(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  const workspace = await ctx.db.get(workspaceId);
  if (!workspace?.meetingsInitialBinding) return false;
  if (workspace.kind !== "personal" || workspace.meetingsFolder !== undefined) return false;
  const binding = await ctx.db.get(workspace.meetingsInitialBinding);
  return binding !== null && binding.workspaceId === workspaceId && binding.provider === "r2" && bindingIsManaged(binding);
}

/** The object made the first private meetings folder (`lib/scaffold/inObject.ts`): record it, unless the person has chosen one since. */
export async function firstMeetingsMade(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace?.kind !== "personal" || workspace.meetingsFolder !== undefined) return;
  await ctx.db.patch(workspaceId, { meetingsFolder: "meetings", meetingsInitialBinding: undefined });
}

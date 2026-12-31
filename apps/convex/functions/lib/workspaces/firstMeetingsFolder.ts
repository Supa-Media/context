import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { bindingIsManaged } from "../managedEncryptionFns/state";
import { insertFolder } from "../nodes/standFolders";

/** Whether this layout is the one that makes a personal workspace's meetings folder, asked once. The trusted binding
 * is the one created for a new empty tree and newly created bucket. `keep`: still owed until the folder is there. */
export async function meetingsFolderOwed(ctx: MutationCtx, workspaceId: Id<"workspaces">, keep = false) {
  const workspace = await ctx.db.get(workspaceId);
  if (!workspace?.meetingsInitialBinding) return false;
  if (!keep) await ctx.db.patch(workspaceId, { meetingsInitialBinding: undefined });
  if (workspace.kind !== "personal" || workspace.meetingsFolder !== undefined) return false;
  const binding = await ctx.db.get(workspace.meetingsInitialBinding);
  if (!binding || binding.workspaceId !== workspaceId || binding.provider !== "r2" || !bindingIsManaged(binding)) return false;
  return true;
}

/** Only after the first personal layout actually landed. No existing node is adopted, moved or changed. */
export async function firstMeetingsFolder(ctx: MutationCtx, workspaceId: Id<"workspaces">) {
  if (!(await meetingsFolderOwed(ctx, workspaceId))) return false;
  const grant = await ctx.db.query("nodeAccess").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first();
  if (grant) return false;
  // This is a starter tree. Decline a larger or ambiguous one, including
  // renamed roles and a legacy child created while the layout was running.
  const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId)).take(128);
  if (rows.length === 128 || rows.some(r => r.role === "meetings" || r.name.trim().normalize("NFKC").toLowerCase() === "meetings")) return false;
  const path = "meetings";
  await ctx.db.patch(workspaceId, { meetingsFolder: path });
  const id = await insertFolder(ctx, workspaceId, path, undefined, Date.now());
  await ctx.db.patch(id, { access: { base: "private" } });
  return true;
}

/**
 * The names an archive's `access.md` writes: each grant on a setting, labelled. The settings themselves are the
 * workspace object's (`lib/filesFns/exportAccess.ts`); who an id is, the control plane keeps.
 *
 * The labels are for the owner's list only. `renderAccessMarkdown` decides whether they are written at all.
 */

import { v, type Infer } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import type { ExportAccessLine } from "./exportAccess";

const lineFields = {
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  base: v.optional(v.union(v.literal("private"), v.literal("team"))),
};
const granteeValidator = v.object({
  kind: v.union(v.literal("user"), v.literal("group"), v.literal("email"), v.literal("members"), v.literal("accounts")),
  id: v.string(),
  role: v.union(v.literal("view"), v.literal("edit")),
});
export const settingValidator = v.object({ ...lineFields, grantees: v.array(granteeValidator) });
export const exportLineValidator = v.object({ ...lineFields, grants: v.array(v.string()) });

/** Each setting with its grants as `access.md` writes them. */
export async function labelledLines(ctx: QueryCtx, lines: Infer<typeof settingValidator>[]): Promise<ExportAccessLine[]> {
  const labels = new Map<string, string>();
  const label = async (grantee: Infer<typeof granteeValidator>) => {
    const key = `${grantee.kind}:${grantee.id}`;
    const known = labels.get(key) ?? (await labelOf(ctx, grantee));
    labels.set(key, known);
    return `${known} (${grantee.role})`;
  };
  const out: ExportAccessLine[] = [];
  for (const { grantees, ...line } of lines) {
    const grants: string[] = [];
    for (const grantee of grantees) grants.push(await label(grantee));
    out.push({ ...line, grants });
  }
  return out;
}

/** How a grantee is written in the list: `@handle`, `group name`, or the address. */
async function labelOf(ctx: QueryCtx, grantee: Infer<typeof granteeValidator>): Promise<string> {
  if (grantee.kind === "email") return grantee.id;
  if (grantee.kind === "members") return "every member";
  if (grantee.kind === "accounts") return "every Context account";
  if (grantee.kind === "group") {
    const group = await ctx.db.get(grantee.id as Id<"workspaceGroups">);
    return group === null ? "group (removed)" : `group ${group.name}`;
  }
  const handle = await handleOf(ctx, grantee.id as Id<"users">);
  return handle === null ? "a person" : `@${handle}`;
}

/**
 * The name a person answers to: the personal context they own, which is how
 * `resolveAddressedUser` maps `@name` back to them. `null` for someone with none.
 */
async function handleOf(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(50);
  for (const membership of memberships) {
    if (membership.role !== "owner") continue;
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace === null || workspace.kind !== "personal") continue;
    // The current name: a changed username keeps its former names' rows here too (`lib/usernameChange.ts`).
    const claim = await ctx.db
      .query("names")
      .withIndex("by_name", (q) => q.eq("name", workspace.slug))
      .unique();
    if (claim !== null && claim.workspaceId === workspace._id) return claim.name;
  }
  return null;
}

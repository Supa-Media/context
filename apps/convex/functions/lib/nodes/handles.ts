import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { resolveAddressedUser } from "../identities";

/** A grant a handle resolved to: a person of this deployment, or a group of this workspace. */
export type Grant = { kind: "user"; userId: Id<"users"> } | { kind: "group"; groupId: Id<"workspaceGroups"> };

/** Handles resolved within one page, so a name that many rows name is looked up once. */
export type Cache = Map<string, Grant | null>;

/**
 * The fact behind an `@name`, in this workspace, or `null`.
 *
 * A group is looked up first: group names are unique across the `names`
 * table, so a group of another workspace is found here and resolves to
 * nothing, rather than falling through to a person of the same name. A
 * person resolves the way every addressed share does (`resolveAddressedUser`).
 */
export async function resolveHandle(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  visibility: string,
  cache: Cache,
): Promise<Grant | null> {
  const cached = cache.get(visibility);
  if (cached !== undefined) return cached;
  const name = visibility.slice(1);
  const group = await ctx.db
    .query("workspaceGroups")
    .withIndex("by_name", (q) => q.eq("name", name))
    .unique();
  let grant: Grant | null;
  if (group !== null) {
    grant = group.workspaceId === workspaceId ? { kind: "group", groupId: group._id } : null;
  } else {
    const userId = await resolveAddressedUser(ctx, { kind: "name", value: name });
    grant = userId === null ? null : { kind: "user", userId };
  }
  cache.set(visibility, grant);
  return grant;
}

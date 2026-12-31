/**
 * Who a row is shared with, as its owner sees it in the share dialog (`nodesAccessObjects.shareListNow`).
 *
 * The list that governs a row is the nearest one that carries a setting: the row's own, when it has a base or a
 * list, or else the nearest folder above that has one, which is what `rowAccess.ts` renders (a folder rule reaches
 * every row under it that sets nothing). The answer says which (`from`), so the dialog can say "Shared like its
 * folder" and offer the note a list of its own.
 *
 * Owner only, like every list write. A grant made by a share (`source: "share"`) is not part of the owner's list and is
 * not shown here; `setAccessRow` never touches one either.
 */

import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { resolveGroupMembers } from "../../groups";
import { groupLabelOf } from "../names";
import { personalWorkspaceOf } from "../faces/people";
import { getMembership } from "../workspaceAuth";
import { accessVersionOf } from "./accessRows";
import { MAX_DOMAINS_PER_WORKSPACE } from "../../workspaceDomains";

const roleValidator = v.union(v.literal("view"), v.literal("edit"));

export const shareEntryValidator = v.union(
  v.object({
    kind: v.literal("user"),
    userId: v.id("users"),
    label: v.string(),
    detail: v.optional(v.string()),
    member: v.boolean(),
    role: roleValidator,
  }),
  v.object({
    kind: v.literal("group"),
    groupId: v.id("workspaceGroups"),
    name: v.string(),
    label: v.string(),
    count: v.number(),
    role: roleValidator,
  }),
  v.object({ kind: v.literal("email"), email: v.string(), role: roleValidator }),
  /**
   * Every real member of the workspace (`rowAccess.ts`), with how many there are now. With base `private` it is
   * the dialog's Members position; the dialog never draws it as a person on the list.
   */
  v.object({ kind: v.literal("members"), role: roleValidator, count: v.number() }),
  /**
   * Every signed-in Context account (`rowAccess.ts`), the dialog's All Context users with base `team`. Only the
   * pinned workspace can hold one; like `members`, never drawn as a person on the list.
   */
  v.object({ kind: v.literal("accounts"), role: roleValidator }),
);

export const shareListValidator = v.union(
  v.null(),
  v.object({
    version: v.number(),
    kind: v.union(v.literal("file"), v.literal("folder")),
    /** The row's own base, or `null` when it takes its folder's. */
    base: v.union(v.literal("private"), v.literal("team"), v.null()),
    /** What everyone else in the workspace gets: `team` only where the governing row's base is `team`. */
    tier: v.union(v.literal("private"), v.literal("team")),
    /** The folder whose setting this row follows, or `null` when the row sets its own (or nothing above does). */
    from: v.union(v.string(), v.null()),
    grantees: v.array(shareEntryValidator),
    /** The domains whose people join this workspace when they sign in, switched on (`workspaceDomains`). */
    domains: v.array(v.string()),
    /**
     * The fingerprint of this row's own base and owner's list (`accessRowFingerprint.cjs`), not the folder's it
     * follows: the dialog sends it back as `expectedRow`, so its write is judged against this row alone (t_c1t8).
     */
    row: v.optional(v.string()),
  }),
);

export type ShareEntry = Infer<typeof shareEntryValidator>;
export type ShareList = Infer<typeof shareListValidator>;

/** How many real members the workspace has: the people a `members` grant reaches. Pin readers are not counted. */
async function memberCountOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<number> {
  const rows = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  return rows.length;
}

/**
 * One grant as the share list reads it, whatever holds it: a Convex `nodeAccess` row (`granteesOf`) or a grant the
 * workspace object names (`nodesAccessObjects.ts`). Ids are strings, as the object sends them.
 */
export type Grantee = { kind: "user" | "group" | "email" | "members" | "accounts"; id: string; role: "view" | "edit" };

export const granteeValidator = v.object({
  kind: v.union(v.literal("user"), v.literal("group"), v.literal("email"), v.literal("members"), v.literal("accounts")),
  id: v.string(),
  role: roleValidator,
});

/** The neutral grantees of a row's Convex grants, as `accessRows.ts` `granteeOf` reads them. */
export function granteesOf(grants: Doc<"nodeAccess">[]): Grantee[] {
  const out: Grantee[] = [];
  for (const grant of grants) {
    if (grant.granteeKind === "user" && grant.granteeUserId !== undefined) out.push({ kind: "user", id: grant.granteeUserId, role: grant.role });
    else if (grant.granteeKind === "group" && grant.granteeGroupId !== undefined) out.push({ kind: "group", id: grant.granteeGroupId, role: grant.role });
    else if (grant.granteeKind === "email" && grant.granteeEmail !== undefined) out.push({ kind: "email", id: grant.granteeEmail, role: grant.role });
    else if (grant.granteeKind === "members") out.push({ kind: "members", id: "members", role: grant.role });
    else if (grant.granteeKind === "accounts") out.push({ kind: "accounts", id: "accounts", role: grant.role });
  }
  return out;
}

export async function entriesOf(ctx: QueryCtx, workspace: Doc<"workspaces">, grantees: Grantee[]): Promise<ShareEntry[]> {
  const out: ShareEntry[] = [];
  for (const grant of grantees) {
    if (grant.kind === "user") {
      const userId = ctx.db.normalizeId("users", grant.id);
      if (userId === null) continue;
      const user = await ctx.db.get(userId);
      if (user === null) continue;
      const member = (await getMembership(ctx, workspace._id, userId)) !== null;
      // An address is shown for a member only: the owner sees members' addresses on the members list already.
      const email = member ? (user.email ?? undefined) : undefined;
      // Someone outside is shown by their @handle where they hold one: the owner may have typed only that, and
      // their name is not the owner's to learn from it. Without a handle, the name as before.
      const handle = member ? undefined : (await personalWorkspaceOf(ctx, userId))?.slug;
      const label = handle !== undefined ? `@${handle}` : (user.name ?? email ?? "Someone outside this workspace");
      out.push({
        kind: "user",
        userId,
        label,
        detail: user.name !== undefined && email !== undefined ? email : undefined,
        member,
        role: grant.role,
      });
    } else if (grant.kind === "group") {
      const groupId = ctx.db.normalizeId("workspaceGroups", grant.id);
      if (groupId === null) continue;
      const group = await ctx.db.get(groupId);
      if (group === null || group.workspaceId !== workspace._id) continue;
      const live = await resolveGroupMembers(ctx, workspace._id, group._id);
      out.push({
        kind: "group",
        groupId: group._id,
        name: group.name,
        label: groupLabelOf(workspace.slug, group.name),
        count: live.length,
        role: grant.role,
      });
    } else if (grant.kind === "email") {
      out.push({ kind: "email", email: grant.id, role: grant.role });
    } else if (grant.kind === "members") {
      out.push({ kind: "members", role: grant.role, count: await memberCountOf(ctx, workspace._id) });
    } else if (grant.kind === "accounts") {
      out.push({ kind: "accounts", role: grant.role });
    }
  }
  return out;
}

/** The base a row's tier follows: `team` only where the governing row's base is `team`. */
export function tierOf(base: "private" | "team" | null | undefined): "private" | "team" {
  return base === "team" ? "team" : "private";
}

/** The governing setting of a row, with its grantees in whatever shape the caller has them. */
export type Governing<G> = {
  /** The row's own base, or `null` when it takes its folder's. */
  base: "private" | "team" | null;
  tier: "private" | "team";
  /** The folder whose setting the row follows, or `null` when it sets its own (or nothing above does). */
  from: string | null;
  grantees: G[];
};

/** The workspace-level facts every list carries: the access version and the domains that let people join. */
export type ShareFrame = { version: number; domains: string[] };

/**
 * The owner's frame for one workspace: the access version and the enabled domains, or `null` when `userId` does not
 * own it (or it does not exist). Its workspace comes back with it, for `entriesOf`.
 */
export async function shareFrameOf(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<(ShareFrame & { workspace: Doc<"workspaces"> }) | null> {
  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null || membership.role !== "owner") return null;
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null) return null;
  const version = await accessVersionOf(ctx, workspaceId);
  const domains = (
    await ctx.db
      .query("workspaceDomains")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(MAX_DOMAINS_PER_WORKSPACE)
  )
    .filter((row) => row.enabled)
    .map((row) => row.domain);
  return { workspace, version, domains };
}

/** The list a row's owner is shown, from its frame, its kind and its governing setting (already read). */
export function shareListOf(
  frame: ShareFrame,
  kind: "file" | "folder",
  governing: Governing<ShareEntry>,
  row?: string,
): ShareList {
  return {
    version: frame.version,
    kind,
    base: governing.base,
    tier: governing.tier,
    from: governing.from,
    grantees: governing.grantees,
    domains: frame.domains,
    ...(row === undefined ? {} : { row }),
  };
}

/** A row's setting as the workspace object sends it (`shares.list`): its base and its grantees. */
export type ObjectSetting = { base: "private" | "team" | null; grantees: Grantee[] };

/** The governing setting of a row as the workspace object reads it: its own, else the nearest folder's, else none. */
export function governingOfObject(answer: { own: ObjectSetting | null; inherited: (ObjectSetting & { path: string }) | null }): Governing<Grantee> {
  if (answer.own !== null) {
    return { base: answer.own.base, tier: tierOf(answer.own.base), from: null, grantees: answer.own.grantees };
  }
  if (answer.inherited !== null) {
    return { base: null, tier: tierOf(answer.inherited.base), from: answer.inherited.path, grantees: answer.inherited.grantees };
  }
  return { base: null, tier: "private", from: null, grantees: [] };
}

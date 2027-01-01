/**
 * Who an entry on a row's list names (`addGrantees.ts`): exactly one of a handle (`@name`, a group of this workspace
 * or any person's own name), a group's id, an email (anyone, inside the workspace or not, with an account or not),
 * `members` (every real member of this workspace, never a pin reader), or `accounts` (every signed-in Context
 * account, held only in the pinned workspace).
 *
 * ## One refusal for every way a grantee can fail to resolve
 *
 * A handle that names nobody, a handle or id of a group of another workspace, a malformed email, a deleted
 * account: all answer `GRANTEE_NOT_FOUND`, with nothing else in the answer, and nothing is written. Otherwise the
 * answer says why, and an id or an address would become an oracle.
 */

import { v } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { parseInvitee } from "../../functions/lib/invitees";
import type { Visibility } from "../../functions/lib/privacy";
import { resolveHandle, type Grant } from "../../functions/lib/nodes/accessBackfill";
import { type GranteeInput, type Role } from "../../functions/lib/nodes/setAccess";
import { getMembership } from "../../functions/lib/workspaceAuth";

/** One entry the owner names. Exactly one of `handle`, `userId`, `groupId`, `email`, `members` or `accounts`. */
export interface GranteeRequest {
  handle?: string;
  /** Every real member of this workspace (`rowAccess.ts`): the share dialog's Members position, with base `private`. */
  members?: true;
  /** Every signed-in Context account (`rowAccess.ts`): All Context users, in the pinned workspace only. */
  accounts?: true;
  /** A person by id: a member of this workspace, or someone a list here already names (`userHeldHere`). */
  userId?: string;
  groupId?: string;
  email?: string;
  role: Role;
}

export type SetGranteesAnswer =
  | { ok: true; version: number }
  | { ok: false; code: "NOT_FOUND" | "FORBIDDEN" | "GRANTEE_NOT_FOUND" | "INVALID" | "CONFLICT" };

export const setGranteesAnswerValidator = v.union(
  v.object({ ok: v.literal(true), version: v.number() }),
  v.object({
    ok: v.literal(false),
    code: v.union(
      v.literal("NOT_FOUND"),
      v.literal("FORBIDDEN"),
      v.literal("GRANTEE_NOT_FOUND"),
      v.literal("INVALID"),
      v.literal("CONFLICT"),
    ),
  }),
);

export const granteeRequestValidator = v.object({
  handle: v.optional(v.string()),
  userId: v.optional(v.string()),
  groupId: v.optional(v.string()),
  email: v.optional(v.string()),
  members: v.optional(v.literal(true)),
  accounts: v.optional(v.literal(true)),
  role: v.union(v.literal("view"), v.literal("edit")),
});

/** One entry as a grantee the rules take, or `null` for one that resolves to nobody (`GRANTEE_NOT_FOUND`). */
export async function resolveEntry(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  entry: GranteeRequest,
  cache: Map<string, Grant | null>,
): Promise<GranteeInput | null> {
  const { role } = entry;
  // Nobody to resolve: the grant names this workspace's own membership, whoever is in it when a note is read.
  if (entry.members === true) return { kind: "members", role };
  // Nobody either, and refused outside the pinned workspace by the write itself (`setAccess.wantedOf`).
  if (entry.accounts === true) return { kind: "accounts", role };
  if (entry.handle !== undefined) {
    // A handle is a name, never an address: `parseInvitee` decides which, and an address is not a handle.
    const parsed = parseInvitee(entry.handle);
    if (!parsed.ok || parsed.invitee.kind !== "name") return null;
    const grant = await resolveHandle(ctx, workspaceId, `@${parsed.invitee.value}` as Visibility, cache);
    if (grant === null) return null;
    if (grant.kind === "group") return { kind: "group", groupId: grant.groupId, role };
    // A name can outlive its account: a deleted person is nobody, the same as a name nobody holds.
    if ((await ctx.db.get(grant.userId)) === null) return null;
    // By handle, a member or anyone outside (decided by the owner, 2026-10-25: "share by @seyi"). Whether a
    // handle is held was never a secret — `names.checkNameAvailable` answers it to any signed-in person — and
    // the list shows an outsider by that handle only, never their name or address (`shareList.ts`).
    return { kind: "user", userId: grant.userId, role };
  }
  if (entry.userId !== undefined) {
    const userId = ctx.db.normalizeId("users", entry.userId);
    if (userId === null || (await ctx.db.get(userId)) === null) return null;
    // By id, only someone the owner already sees: a member, or a person some list in this workspace already
    // names (the share dialog sends the lists it shows back by id). Anyone else is named by email.
    if ((await getMembership(ctx, workspaceId, userId)) === null && !(await userHeldHere(ctx, workspaceId, userId))) {
      return null;
    }
    return { kind: "user", userId, role };
  }
  if (entry.groupId !== undefined) {
    const groupId = ctx.db.normalizeId("workspaceGroups", entry.groupId);
    if (groupId === null) return null;
    const group = await ctx.db.get(groupId);
    if (group === null || group.workspaceId !== workspaceId) return null;
    return { kind: "group", groupId, role };
  }
  const parsed = parseInvitee(entry.email ?? "");
  if (!parsed.ok || parsed.invitee.kind !== "email") return null;
  return { kind: "email", email: parsed.invitee.value, role };
}

/** Whether some row of this workspace already lists this person by id (an owner's grant, not a share's). */
async function userHeldHere(ctx: MutationCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<boolean> {
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("granteeUserId", userId))
    .take(5);
  return grants.some((grant) => grant.source !== "share");
}

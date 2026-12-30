/**
 * The `@name` rules one person reaches, in one workspace.
 *
 * `privacy.md` may point a folder or a note at a name — `2-areas/hr:
 * @atlas-leads`, or `@kola` for one person. The manifest holds the
 * **reference**; this module answers the **fact**, which is the split the whole
 * design rests on: a name in a file travels with the bucket, stays legible on
 * export, and means nothing on its own, so removing somebody from the workspace
 * closes every folder they could reach at once without a byte of the customer's
 * storage being touched.
 *
 * ## Everything here is intersected with live membership
 *
 * Two sources, and both are intersected rather than trusted:
 *
 *  - **Groups of this workspace** the caller is a live member of. A
 *    `workspaceGroupMembers` row grants nothing by itself — the property
 *    `resolveGroupMembers` was written for, and until now only the console's
 *    listing depended on it. It is load-bearing on the read path here.
 *  - **Handles the caller personally answers to.** `identifiersForUser`
 *    gathers candidates and its own docstring says they are candidates:
 *    "every row it finds must still be put back through `resolveAddressedUser`
 *    before anything is shown, because only that function decides who an
 *    identifier belongs to". That instruction is followed literally below, and
 *    it is the difference between a handle and a claim to one.
 *
 * ## Why the caller's membership is re-checked here
 *
 * Some callers already checked membership. This function returns a
 * **capability**, and a capability function that is safe
 * only because of what its caller happened to do first is one refactor away
 * from handing a group's folders to somebody who left. The cost is one indexed
 * read, and none when the caller hands in the row it read in this same
 * transaction (`resolveFileAccess`): that row is still checked to be this
 * person's membership of this workspace, and anything else counts as none.
 *
 * ## Why this is not in `lib/clearance.ts`
 *
 * That module is pure and cannot reach a database, the same split
 * `lib/invitees.ts` and `lib/identities.ts` already keep: a clearance is a
 * value and must stay testable without a `ctx`, while resolving one is nothing
 * but database reads.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { nameIdentifiersForUser, resolveAddressedUser } from "./identities";
import { accessRowsOf } from "./nodes/accessRows";
import { accessNamesFor } from "./nodes/rowAccess";
import { ownedConfirmedEmailsOf } from "./signInEmails";

/**
 * The most rows one of these lookups will scan.
 *
 * An unbounded `.collect()` is a read whose cost is set by whoever can insert
 * rows. Mirrors `MAX_GROUPS_PER_WORKSPACE` in `functions/groups.ts` and
 * `MAX_IDENTIFIERS_SCANNED` in `lib/identities.ts`; a caller in more groups
 * than this reaches the first hundred, which is a ceiling no real workspace
 * meets rather than a policy.
 */
const MAX_NAMES_SCANNED = 100;

/**
 * Every `@name` this person reaches rules through, in this workspace.
 *
 * Returned **without** the leading `@`, because that is how both
 * `workspaceGroups.name` and a workspace slug are stored; `clearanceOf` adds
 * the prefix once, where the comparison against `effectiveVisibility` happens.
 * Prefixing in two places is how a set lookup silently never matches.
 *
 * An empty array is the honest answer for a caller who is not a member, who is
 * in no group, and who has no handle — and all three are the same answer on
 * purpose, because a caller must not be able to tell them apart.
 */
export async function grantedNamesFor(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
  /**
   * The caller's membership row of this workspace, when the caller has just read it in this same transaction
   * (`resolveFileAccess`, through `requireWorkspaceAccess`). Handed in so it is not read twice; it is checked to be
   * that row, of this workspace and this person, and a row that is not is no membership. Omitted, it is read here.
   */
  held?: Doc<"workspaceMembers">,
): Promise<string[]> {
  return await namesForMember(ctx, workspaceId, userId, held, () => accessRowsOf(ctx, workspaceId));
}

/** A shared room in one query. Only the workspace rows are common. Each
 * participant still proves their own membership, groups, handles and email. */
export function roomGrants(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  let pending: ReturnType<typeof accessRowsOf> | undefined;
  const rows = () => (pending ??= accessRowsOf(ctx, workspaceId));
  return {
    rows,
    namesFor: (userId: Id<"users">, membership: Doc<"workspaceMembers">) =>
      namesForMember(ctx, workspaceId, userId, membership, rows),
  };
}

async function namesForMember(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
  held: Doc<"workspaceMembers"> | undefined,
  readRows: () => ReturnType<typeof accessRowsOf>,
): Promise<string[]> {
  const membership =
    held !== undefined
      ? held.workspaceId === workspaceId && held.userId === userId
        ? held
        : null
      : await ctx.db
          .query("workspaceMembers")
          .withIndex("by_workspace_user", (q) =>
            q.eq("workspaceId", workspaceId).eq("userId", userId),
          )
          .unique();
  if (membership === null) return [];

  const names = new Set<string>();
  const groupIds: Id<"workspaceGroups">[] = [];

  const groupRows = await ctx.db
    .query("workspaceGroupMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_NAMES_SCANNED);
  for (const row of groupRows) {
    // `workspaceId` is denormalized onto the row precisely so a group of
    // another workspace cannot travel here on a shared user id. Checked
    // against the row rather than by loading the group, so a mismatch costs
    // nothing and cannot be skipped by a group that has since been deleted.
    if (row.workspaceId !== workspaceId) continue;
    const group = await ctx.db.get(row.groupId);
    if (group === null || group.workspaceId !== workspaceId) continue;
    names.add(group.name);
    groupIds.push(group._id);
  }

  // Only the names: the addresses and numbers `identifiersForUser` also gathers were read and dropped here.
  for (const identifier of await nameIdentifiersForUser(ctx, userId)) {
    // The gathering is candidates; this is the authority. A `names` row or a
    // personal workspace slug that resolves to somebody else — or to nobody,
    // which is what an ambiguous claim resolves to — grants nothing.
    const owner = await resolveAddressedUser(ctx, identifier);
    if (owner !== userId) continue;
    names.add(identifier.value);
  }

  // A grant on a row names the caller by its token (`rowAccess.ts`). The membership check above has already run, so a
  // person named by a grant who is no longer a member of this workspace gets nothing. The token is stored without
  // its `@`, as the names above are.
  // An email grant matches only an address this account alone holds (`ownedConfirmedEmailsOf`).
  // The rows first, and the caller's addresses only when a row grants an address: an email grant is the one thing
  // they match (`accessNamesFor`), and proving each address the caller's alone is several reads per address.
  const rows = await readRows();
  const emails = rows.some((row) => row.grantees.some((grantee) => grantee.kind === "email"))
    ? await ownedConfirmedEmailsOf(ctx, userId)
    : [];
  for (const name of accessNamesFor({ userId, groupIds, emails, member: true, account: true }, rows)) {
    names.add(name.slice(1));
  }

  return [...names];
}

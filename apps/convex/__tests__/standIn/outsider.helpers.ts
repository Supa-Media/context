/**
 * A granted read judged over rows kept in Convex, as production did until the workspace objects judged them all
 * (`functions/lib/grants/fromObject.ts`), for the worlds of the tests that have no object. Used by `./fromObject.helpers.ts`.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { clearanceOf } from "../../functions/lib/clearance";
import { normalizePath } from "../../functions/lib/fileOps";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { blockedBy } from "../../functions/lib/blocks";
import { accessNamesFor, editNameFor, renderAccess, viewNameFor, type AccessRow } from "../../functions/lib/nodes/rowAccess";
import { canSee, type PrivacyOverrides, type PrivacyRule } from "../../functions/lib/privacy";
import { ownedConfirmedEmailsOf } from "../../functions/lib/signInEmails";
import { getMembership } from "../../functions/lib/workspaceAuth";
import { isReservedReviewer } from "../../functions/lib/reviewerAccount";
import { located, nodeAt } from "../../functions/lib/nodes/paths";

/** No empty, `.` or `..` segments and no backslash, so the folder a path names by text is the one it is under. */
function isCanonicalPath(path: string): boolean {
  return path !== "" && !path.includes("\\") && path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** The row whose setting decides `path`: an exact note row, else the nearest folder's that sets anything; or null. */
function governingRowOf(rows: readonly AccessRow[], path: string): AccessRow | null {
  let folder: AccessRow | null = null;
  for (const row of rows) {
    if (row.base === undefined && row.grantees.length === 0) continue;
    if (row.kind === "file") {
      if (row.path === path) return row;
    } else if ((row.path === path || path.startsWith(`${row.path}/`)) && (folder === null || row.path.length > folder.path.length)) {
      folder = row;
    }
  }
  return folder;
}

/**
 * The most grant rows one lookup reads, across both indexes.
 *
 * An outsider with more grants than this reaches the first two hundred, which
 * is a ceiling no real account meets rather than a policy. Mirrors
 * `MAX_NAMES_SCANNED` in `grantedNames.ts`.
 */
export const MAX_OUTSIDER_GRANTS_SCANNED = 200;

/** One outsider's view of one workspace: the names they hold there, and the guest rendering of its rows. */
export interface GuestView {
  workspaceId: Id<"workspaces">;
  names: readonly string[];
  rules: PrivacyRule[];
  overrides: PrivacyOverrides;
  /** The workspace's live access rows the view was rendered from, for the edit walk. */
  rows: readonly AccessRow[];
}

/** A row an outsider may read, as the live rows say it is. */
export interface GrantedNode {
  path: string;
  kind: "file" | "folder";
  names: string[];
  /** Whether the outsider holds `edit` on the row that governs this note (`guestCanEdit`). Never for a folder. */
  canEdit: boolean;
}

/**
 * Whether the guest view opens `path`. The only test an outsider's read or
 * listing is judged by: `canSee` at `team` scope, with the names the guest holds
 * and the guest rendering of the live rows. Plumbing (`.context/`, `privacy.md`)
 * is refused by `canSee` itself.
 */
export function guestCanSee(view: GuestView, path: string): boolean {
  return canSee(path, "team", view.rules, view.overrides, clearanceOf("team", view.names).names);
}

/**
 * Whether the guest view lets its holder write `path`'s body: the path opens to
 * them, it is a canonical note path, and the row that governs it names them with
 * `edit`. A view grant is not enough, and an edit grant on some other row (a
 * folder whose note sets its own list) is not enough: a note's list replaces its
 * folder's.
 */
export function guestCanEdit(view: GuestView, path: string): boolean {
  if (!isCanonicalPath(path) || !guestCanSee(view, path)) return false;
  const governing = governingRowOf(view.rows, path);
  return governing !== null && view.names.includes(editNameFor(governing.noteId));
}

/**
 * The caller's guest view of one workspace, or `null` when they have no place there.
 *
 * `null` for: rows mode not on (grants are read from rows only), a workspace
 * that does not exist, a caller who is a member (they take `grantedNamesFor`),
 * and a caller who holds no name in it. Every one of those is the same refusal
 * upstream, so none is told apart.
 */
export async function guestViewOf(
  ctx: QueryCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
  emails?: readonly string[],
): Promise<GuestView | null> {
  if ((await ctx.db.get(workspaceId)) === null) return null;
  if ((await getMembership(ctx, workspaceId, userId)) !== null) return null;
  // A grant naming the reserved reviewer reaches nothing (`reviewerAccount.ts`).
  if (await isReservedReviewer(ctx, userId)) return null;
  const rows = await accessRowsOf(ctx, workspaceId);
  const held = emails ?? (await ownedConfirmedEmailsOf(ctx, userId));
  const names = withoutBlockedGrants(accessNamesFor({ userId, emails: held }, rows), await blockedGrantNames(ctx, userId, workspaceId, held));
  if (names.length === 0) return null;
  const { rules, overrides } = renderAccess(rows, "guest");
  return { workspaceId, names, rules, overrides, rows };
}

function withoutBlockedGrants(names: string[], blocked: ReadonlySet<string>): string[] {
  return blocked.size === 0 ? names : names.filter((name) => !blocked.has(name));
}

/**
 * The names the caller holds in this workspace only through grants written by people they blocked.
 *
 * Empty, after one indexed read, for a caller who has blocked nobody. Otherwise the grant rows naming the
 * caller here (by account, and by each confirmed address) are grouped by row; a row every one of whose grants
 * a blocked person wrote gives up its view and edit names.
 */
async function blockedGrantNames(
  ctx: QueryCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
  emails: readonly string[],
): Promise<Set<string>> {
  const blocked = await blockedBy(ctx, userId);
  if (blocked.size === 0) return new Set();
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("granteeUserId", userId))
    .take(MAX_OUTSIDER_GRANTS_SCANNED);
  for (const email of emails) {
    const room = MAX_OUTSIDER_GRANTS_SCANNED - grants.length;
    if (room <= 0) break;
    const lower = email.trim().toLowerCase();
    grants.push(
      ...(await ctx.db
        .query("nodeAccess")
        .withIndex("by_workspace_email", (q) => q.eq("workspaceId", workspaceId).eq("granteeEmail", lower))
        .take(room)),
    );
  }
  // Per row: whether any grant naming the caller there was written by someone they have not blocked.
  const kept = new Map<Id<"nodes">, boolean>();
  for (const grant of grants) {
    const clean = grant.grantedBy === undefined || !blocked.has(grant.grantedBy);
    kept.set(grant.nodeId, (kept.get(grant.nodeId) ?? false) || clean);
  }
  const out = new Set<string>();
  for (const [nodeId, clean] of kept) {
    if (clean) continue;
    const node = await ctx.db.get(nodeId);
    if (node === null) continue;
    const noteId = node.noteId ?? node._id;
    out.add(viewNameFor(noteId));
    out.add(editNameFor(noteId));
  }
  return out;
}

/**
 * The node a locator names, if it is live: by its stable note id, or by a path.
 *
 * Exactly one of the two. An id that names two rows (a duplicate the repair
 * tool has not yet fixed) names neither, so it is refused rather than guessed.
 * A trashed row is not live: trashing moves it under `.context/`, and a row
 * carrying a `goneAt` tombstone is already gone.
 */
async function liveNodeFor(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  locator: { noteId?: string; path?: string },
): Promise<Doc<"nodes"> | null> {
  if ((locator.noteId === undefined) === (locator.path === undefined)) return null;
  let node: Doc<"nodes"> | null;
  if (locator.noteId !== undefined) {
    const found = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", locator.noteId as string))
      .take(2);
    if (found.length !== 1) return null;
    node = await located(ctx.db, found[0]);
  } else {
    const normalized = normalizePath(locator.path as string);
    if (normalized === null) return null;
    node = await nodeAt(ctx.db, workspaceId, normalized);
  }
  if (node === null || node.goneAt !== undefined) return null;
  return node;
}

/**
 * The one node an outsider may read or list, or `null` for every refusal.
 *
 * `null` is the answer for a path that is not there, a node that is trashed, a
 * note that exists and is not granted, a grant in another workspace, and a
 * caller who is a member or a stranger. The caller cannot tell those apart, and
 * the caller of this function does not need to.
 */
export async function authorizeGrant(
  ctx: QueryCtx,
  args: { userId: Id<"users">; workspaceId: Id<"workspaces">; noteId?: string; path?: string },
): Promise<GrantedNode | null> {
  const view = await guestViewOf(ctx, args.userId, args.workspaceId);
  if (view === null) return null;
  const node = await liveNodeFor(ctx, args.workspaceId, { noteId: args.noteId, path: args.path });
  if (node === null) return null;
  if (!guestCanSee(view, node.path)) return null;
  const canEdit = node.kind === "file" && guestCanEdit(view, node.path);
  return { path: node.path, kind: node.kind, names: [...view.names], canEdit };
}

/**
 * The paths of a listing an outsider may see, out of `paths`, in one workspace.
 *
 * A listing comes from the engine at `team` scope with the outsider's names,
 * which applies the member rendering. This is the guest rendering's answer for
 * each entry, so a `team` subfolder inside a granted folder, which a member would
 * see, is left out for the outsider.
 */
export async function visibleGrantedPaths(
  ctx: QueryCtx,
  args: { userId: Id<"users">; workspaceId: Id<"workspaces">; paths: readonly string[] },
): Promise<string[]> {
  const view = await guestViewOf(ctx, args.userId, args.workspaceId);
  if (view === null) return [];
  return args.paths.filter((path) => guestCanSee(view, path));
}

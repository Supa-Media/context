/**
 * The workspace's access rows, read from the database as `rowAccess.ts`
 * takes them. Shared by the parity check (`accessParity.ts`) and every reader
 * that answers from rows once `nodeMigration.accessSource` is `rows`
 * (`readerRules.ts`, `grantedNames.ts`), so they cannot read rows differently.
 *
 * Readers read the snapshot one derivation leaves on `nodeAccessState` (one
 * document, not a scan of the tree). The snapshot is absent while a derivation
 * walks and when the set is too large to hold, and then the scan answers.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { pinnedContextWorkspace } from "../pinnedContext";
import { withPendingPrivate } from "./pendingAccess";
import { withSealedChats } from "./sealedChats";
import type { AccessRow, Grantee } from "./rowAccess";
import { movingRowMoves, withMovingAccess } from "./rowMoveChunks";
import { located, nodePaths } from "./paths";

function granteeOf(grant: Doc<"nodeAccess">): Grantee | null {
  // Who wrote it and when, on the grantees an outsider can hold (`Grantee.grantedBy`, `grantedAt`). No rendering reads them.
  const by = { ...(grant.grantedBy !== undefined ? { grantedBy: grant.grantedBy as string } : {}), grantedAt: grant.at };
  if (grant.granteeKind === "user" && grant.granteeUserId !== undefined) {
    return { kind: "user", id: grant.granteeUserId, role: grant.role, ...by };
  }
  if (grant.granteeKind === "group" && grant.granteeGroupId !== undefined) {
    return { kind: "group", id: grant.granteeGroupId, role: grant.role };
  }
  if (grant.granteeKind === "email" && grant.granteeEmail !== undefined) {
    return { kind: "email", id: grant.granteeEmail, role: grant.role, ...by };
  }
  if (grant.granteeKind === "members") return { kind: "members", id: "members", role: grant.role };
  if (grant.granteeKind === "accounts") return { kind: "accounts", id: "accounts", role: grant.role };
  return null;
}

/**
 * Every row that carries an access setting, read by scanning the tree and the
 * grants. Tombstones included: the derivation covers them too. This is the
 * truth the snapshot is rebuilt from, and the fallback while there is none.
 */
export async function scanAccessRows(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<AccessRow[]> {
  // Only the rows with a setting of their own, and the rows a grant names: a big workspace's whole tree is more
  // than one function may read (a chunked Archive rename stopped for good on "Too many bytes read", 2026-10-22).
  const rows = new Map<string, Doc<"nodes">>();
  for (const base of ["private", "team"] as const) {
    const set = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_access", (q) => q.eq("workspaceId", workspaceId).eq("access.base", base))
      .collect();
    for (const row of set) rows.set(row._id, row);
  }
  const paths = await nodePaths(ctx.db, workspaceId);
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  const granteesByNode = new Map<string, Grantee[]>();
  for (const grant of grants) {
    const grantee = granteeOf(grant);
    if (grantee === null) continue;
    const list = granteesByNode.get(grant.nodeId) ?? [];
    list.push(grantee);
    granteesByNode.set(grant.nodeId, list);
    if (!rows.has(grant.nodeId)) {
      const row = await ctx.db.get(grant.nodeId);
      if (row !== null && row.workspaceId === workspaceId) rows.set(row._id, row);
    }
  }
  // Each at the path it is at now; a row its parents spell no path for is reached by no reader, and judges nothing.
  const placed: Doc<"nodes">[] = [];
  for (const row of rows.values()) {
    const at = await located(ctx.db, row, paths);
    if (at !== null) placed.push(at);
  }
  // In path order, as the tree's index gave them before.
  const ordered = placed.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const out: AccessRow[] = [];
  const gone = new Set<string>();
  for (const row of ordered) {
    const grantees = granteesByNode.get(row._id) ?? [];
    if (row.access === undefined && grantees.length === 0) continue;
    if (row.goneAt !== undefined) gone.add(row.noteId ?? row._id);
    out.push({
      path: row.path,
      noteId: row.noteId ?? row._id,
      kind: row.kind,
      base: row.access?.base,
      grantees,
    });
  }
  return onePerPath(out, gone);
}

/**
 * At most one row for each path and kind, which `renderAccess` takes as given: it throws on a second one, and that
 * failed every list and read judged by the workspace's rows, Shared with me among them.
 *
 * A folder moved onto a trashed folder's name leaves the trashed rows beneath it in place, so a trashed row and a
 * live one can both carry a setting at one path. The live row is the one read there, as the move itself has it for
 * the folder's own row (`builtMove.ts`). Where nothing says which row is live (`gone` is empty for a stored
 * snapshot) and more than one is left, the path is closed: private, with nobody named. Never the wider of the two.
 */
export function onePerPath(rows: AccessRow[], gone: ReadonlySet<string> = new Set()): AccessRow[] {
  const at = new Map<string, AccessRow[]>();
  for (const row of rows) {
    const key = `${row.kind}:${row.path}`;
    at.set(key, [...(at.get(key) ?? []), row]);
  }
  if (at.size === rows.length) return rows;
  return [...at.values()].map((twins) => {
    if (twins.length === 1) return twins[0];
    const live = twins.filter((row) => !gone.has(row.noteId));
    if (live.length === 1) return live[0];
    return { ...(live[0] ?? twins[0]), base: "private" as const, grantees: [] };
  });
}

/**
 * The workspace's `nodeAccessState` row, read once per query.
 *
 * It holds the access snapshot, the largest thing a reader reads, and one
 * query used to read it up to four times: the rules, the rules' etag, and the
 * access version each asked again (`nodesPrivacy.authority`, the live head,
 * folder listings; Convex invoice, owner 2026-10-30). A query cannot change
 * it, so its first answer is the answer for the rest of the query. A mutation
 * (a `db` that can write) always reads afresh, as it may have just written it.
 */
const stateReads = new WeakMap<object, Map<string, Promise<Doc<"nodeAccessState"> | null>>>();

export async function accessStateOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<Doc<"nodeAccessState"> | null> {
  const read = () =>
    ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
  if ("insert" in ctx.db) return await read();
  let reads = stateReads.get(ctx.db);
  if (reads === undefined) stateReads.set(ctx.db, (reads = new Map()));
  let state = reads.get(workspaceId);
  if (state === undefined) reads.set(workspaceId, (state = read()));
  return await state;
}

/**
 * The version of this workspace's access rows: bumped by every finished derivation, `0` before the first.
 * The small `nodeAccessVersions` row when it exists, so this does not load the snapshot. Absent until the
 * next derivation (or a grant resolve that records it), and then the snapshot's own version.
 */
export async function accessVersionOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<number> {
  const small = await ctx.db
    .query("nodeAccessVersions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (small !== null) return small.version;
  const state = await accessStateOf(ctx, workspaceId);
  return state?.version ?? 0;
}

/**
 * The access rows a reader judges by: the snapshot one document holds when a
 * finished derivation left one, else the scan.
 */
export async function accessRowsOf(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  movingNow?: Doc<"rowMoves">[],
): Promise<AccessRow[]> {
  const state = await accessStateOf(ctx, workspaceId);
  const rows = await settingRowsOf(ctx, workspaceId, state);
  // A folder moving in pages is judged by the same rules at both its names (`rowMoveChunks.ts`). A query that has
  // read the moves still moving already (`movingRowMoves`) hands them in, so they are not read twice.
  const moving = withMovingAccess(rows, movingNow ?? (await movingRowMoves(ctx.db, workspaceId)));
  // A private access waiting for its row closes the path before the row exists (`pendingAccess.ts`).
  const pending = withPendingPrivate(moving, state?.pending, Date.now());
  const honoured = await withAccountsHonoured(ctx, workspaceId, pending);
  // Group Tex's chat homes, sealed from every role in the pinned workspace (`withSealedChats`).
  return await withSealedChats(ctx, workspaceId, honoured);
}

/**
 * The rows that carry a setting, before any overlay: the snapshot, else the scan. What the workspace object is sent
 * to render its own rules from (`accessSet.ts`), so both sides start from the same rows.
 */
export async function settingRowsOf(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  state: Doc<"nodeAccessState"> | null,
): Promise<AccessRow[]> {
  return state?.snapshot !== undefined
      ? onePerPath(state.snapshot.map((entry) => ({
          path: entry.path,
          noteId: entry.noteId,
          kind: entry.kind,
          base: entry.base,
          grantees: entry.grantees.map((grantee) => ({
            kind: grantee.kind,
            id: grantee.id,
            role: grantee.role,
            ...(grantee.grantedBy !== undefined ? { grantedBy: grantee.grantedBy } : {}),
            ...(grantee.grantedAt !== undefined ? { grantedAt: grantee.grantedAt } : {}),
          })),
        })))
      : await scanAccessRows(ctx, workspaceId);
}

/**
 * The rows with every `accounts` grant taken out, unless this is the pinned workspace. "Every signed-in Context
 * account" is that one workspace's level and nobody else's (non-negotiable #5): a grant of it anywhere else, however
 * it got there, opens nothing and gives nobody a name. A row left with neither a base nor a list carried no
 * setting of its own and is dropped, as `scanAccessRows` drops one. One extra read only where such a grant exists.
 */
export async function withAccountsHonoured(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  rows: AccessRow[],
): Promise<AccessRow[]> {
  if (!rows.some((row) => row.grantees.some((grantee) => grantee.kind === "accounts"))) return rows;
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned !== null && pinned._id === workspaceId) return rows;
  return rows
    .map((row) => ({ ...row, grantees: row.grantees.filter((grantee) => grantee.kind !== "accounts") }))
    .filter((row) => row.base !== undefined || row.grantees.length > 0);
}

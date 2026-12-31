/**
 * Setting one tree row's access in rows mode (`nodeMigration.accessSource` =
 * `rows`), where the rows are the truth (`docs/decisions/app-and-console/
 * convex-tree.md`, privacy-rows plan PR 3).
 *
 * A row's base is `nodes.access` (`private` or `team`, or unset to inherit);
 * its list is the `nodeAccess` grants whose source is `owner` (an owner set
 * them here). `share` grants are an owner's share of their own and are never
 * touched. In rows mode the `privacy.md` derived grants are dropped too,
 * since nothing derives them any more.
 *
 * Never creates a row. A path with no row takes a base as pending access
 * (`pendingAccess.ts`), which the row gets when it is born at that path; a list
 * on such a path is `NOT_FOUND`. Every change bumps `nodeAccessState.version`
 * and rebuilds the snapshot readers answer from (a pending change rebuilds nothing:
 * readers render pending access from the state itself).
 *
 * A private <-> team change with no `grantees` keeps the owner's list: a list that is
 * given (`[]` and `"inherit"` included) replaces it, and a reset of the base to
 * `inherit` clears it. Every change of the owner's
 * list writes one `access.list` audit row; a refused change writes none.
 */

import { normalizeEmail } from "@context/shared";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { recordAudit } from "../audit";
import type { MoveRefusal } from "../fileOps/refusals";
import { effectiveVisibility, visibilityOf } from "../privacy";
import { moveOutcome } from "../../../../mcp/src/privacy/landing.js";
import { putAccessVersion, refreshSnapshot } from "./accessBackfill";
import { pinnedContextWorkspace } from "../pinnedContext";
import { scanAccessRows } from "./accessRows";
import { livePending, PENDING_MAX } from "./pendingAccess";
import { renderAccess, type AccessRow, type Grantee } from "./rowAccess";
import { recordRouteChangeAtHandler } from "../websites/routeChangeAt";
import { treeAudiences } from "../treeAudiences";
import { stampTreeAudiences } from "../../treeSignals";
import { rulesForReaders } from "./readerRules";
import { nodeAt } from "./paths";
import { granteesOf } from "./shareList";
import { sealedChange } from "./sealedChats";
import { texEditRefused, texTeamRefused } from "@context/shared/src/texFolderEdit.cjs";
import { accessRowFingerprint } from "@context/shared/src/accessRowFingerprint.cjs";
import { texFolderPath } from "../noteIds/texHome";

export type Role = "view" | "edit";
export type Base = "private" | "team" | "inherit";

/** The most grantees one row's list may hold. Past it a list is refused (`INVALID`), and nothing is written. */
export const MAX_GRANTEES = 100;

/** One grantee the owner names. Users and groups by id; emails are normalized here. */
export type GranteeInput =
  | { kind: "user"; userId: Id<"users">; role: Role }
  | { kind: "group"; groupId: Id<"workspaceGroups">; role: Role }
  | { kind: "email"; email: string; role: Role }
  /** Every real member of the workspace (`rowAccess.ts`). */
  | { kind: "members"; role: Role }
  /** Every signed-in Context account (`rowAccess.ts`): written in the pinned workspace only (`wantedOf`). */
  | { kind: "accounts"; role: Role };

/**
 * One grant already on a row, as the grantee a list write takes back: a write that rebuilds a list from what is
 * there must carry every kind, `members` included, or it drops that grant without anybody asking. `null` for a
 * grant missing the id its kind needs.
 */
export function granteeInputOf(grant: Doc<"nodeAccess">): GranteeInput | null {
  if (grant.granteeKind === "user" && grant.granteeUserId !== undefined) {
    return { kind: "user", userId: grant.granteeUserId, role: grant.role };
  }
  if (grant.granteeKind === "group" && grant.granteeGroupId !== undefined) {
    return { kind: "group", groupId: grant.granteeGroupId, role: grant.role };
  }
  if (grant.granteeKind === "email" && grant.granteeEmail !== undefined) {
    return { kind: "email", email: grant.granteeEmail, role: grant.role };
  }
  if (grant.granteeKind === "members") return { kind: "members", role: grant.role };
  if (grant.granteeKind === "accounts") return { kind: "accounts", role: grant.role };
  return null;
}

/** Who asks. Changing a list is the owner's; a base alone may be an editor's (`/gateway/privacy` checks the grant). */
export interface Actor {
  userId: Id<"users">;
  role: "owner" | "editor" | "member";
  /**
   * The OAuth client that acted, where the change is made under somebody's
   * authority rather than by their own hand (`bugNotes.shareWithTeam` names
   * the team under the owner). Audited beside them, so the trail does not
   * read as a grant they sat down and made.
   */
  clientId?: string;
}

export interface SetAccessArgs {
  workspaceId: Id<"workspaces">;
  path: string;
  base: Base;
  /**
   * The list that replaces the owner's. Omitted keeps the owner's list as it is;
   * `[]` or `"inherit"` clears it.
   */
  grantees?: GranteeInput[] | "inherit";
  /** The `nodeAccessState.version` the caller read; a different one is a `CONFLICT`. Not asked when `expectedRow` is given. */
  expectedVersion?: number;
  /**
   * The fingerprint of the row the caller read (`accessRowFingerprint.cjs`): when given, the write is judged against
   * this row alone, so a change to another note's row is no `CONFLICT`, and a change to this row made elsewhere is.
   */
  expectedRow?: string;
  /** The tier the caller read the path at: anything else now is a `CONFLICT`, whether `expectedVersion` came or not. */
  saw?: "team";
  /** Only for a path with no row yet: which row the pending access is for. A file unless said. */
  kind?: "file" | "folder";
  actor: Actor;
}

export type SetAccessCode = "CONFLICT" | "NOT_FOUND" | "FORBIDDEN" | "PENDING_FULL" | "INVALID";
export type SetAccessAnswer = { ok: true; version: number } | { ok: false; code: SetAccessCode };

/** A grant's identity for comparing two lists: who, and at what role. */
function keyOf(grant: { granteeKind: string; granteeUserId?: string; granteeGroupId?: string; granteeEmail?: string; role: string }): string {
  return `${grant.granteeKind}:${grant.granteeUserId ?? grant.granteeGroupId ?? grant.granteeEmail ?? ""}:${grant.role}`;
}

export interface Wanted {
  kind: "user" | "group" | "email" | "members" | "accounts";
  granteeUserId?: Id<"users">;
  granteeGroupId?: Id<"workspaceGroups">;
  granteeEmail?: string;
  role: Role;
  /** Who gave it and when, where the caller knows (the object's mirror). Otherwise `writeRowAccess` decides. */
  given?: { by?: Id<"users">; at: number };
}

/**
 * The grantees as rows: each id must be real here (a group of this workspace,
 * a user who exists), and an email is normalized. `null` for a grantee that
 * resolves to nothing, which is refused as one.
 *
 * `accounts` resolves only in the pinned workspace. Anywhere else "every signed-in Context account" would be a
 * setting that publishes a note to anyone who signs up, which non-negotiable #5 rules out, so it resolves to
 * nothing there and the whole write is refused (`docs/decisions/privacy-and-sharing/all-context-users.md`).
 */
export async function wantedOf(ctx: MutationCtx, workspaceId: Id<"workspaces">, grantees: GranteeInput[]): Promise<Wanted[] | null> {
  const out: Wanted[] = [];
  const seen = new Set<string>();
  for (const grantee of grantees) {
    let wanted: Wanted;
    if (grantee.kind === "user") {
      if ((await ctx.db.get(grantee.userId)) === null) return null;
      wanted = { kind: "user", granteeUserId: grantee.userId, role: grantee.role };
    } else if (grantee.kind === "members") {
      wanted = { kind: "members", role: grantee.role };
    } else if (grantee.kind === "accounts") {
      const pinned = await pinnedContextWorkspace(ctx);
      // Read only: a sign-up must never be enough to change a note.
      if (pinned === null || pinned._id !== workspaceId || grantee.role !== "view") return null;
      wanted = { kind: "accounts", role: grantee.role };
    } else if (grantee.kind === "group") {
      const group = await ctx.db.get(grantee.groupId);
      if (group === null || group.workspaceId !== workspaceId) return null;
      wanted = { kind: "group", granteeGroupId: grantee.groupId, role: grantee.role };
    } else {
      const email = normalizeEmail(grantee.email);
      if (email.length === 0) return null;
      wanted = { kind: "email", granteeEmail: email, role: grantee.role };
    }
    const key = keyOf({
      granteeKind: wanted.kind,
      granteeUserId: wanted.granteeUserId,
      granteeGroupId: wanted.granteeGroupId,
      granteeEmail: wanted.granteeEmail,
      role: wanted.role,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(wanted);
  }
  return out;
}

/**
 * A base on a path with no row yet: kept as pending access until the row is born at that path
 * (`pendingAccess.ts`). Only a base can wait; a list needs its row, so it is `NOT_FOUND`, as it always was.
 * `inherit` drops a waiting entry. Every change moves the version, as a row's change does.
 */
async function setPendingAccess(
  ctx: MutationCtx,
  args: SetAccessArgs,
  state: Doc<"nodeAccessState"> | null,
): Promise<SetAccessAnswer> {
  const { workspaceId, path, base } = args;
  if (args.grantees !== undefined && args.grantees !== "inherit" && args.grantees.length > 0) {
    return { ok: false, code: "NOT_FOUND" };
  }
  const now = Date.now();
  const version = state?.version ?? 0;
  const waiting = livePending(state?.pending, now);
  const had = waiting.find((entry) => entry.path === path);
  // A path with no row yet is compared too: its fingerprint is the waiting entry's base with no list, or the empty row
  // (Steve Jobs, t_c1t8, 06:59Z Dec 13: a pending path can't go unchecked).
  if (args.expectedRow !== undefined && args.expectedRow !== accessRowFingerprint(had?.base ?? null, [])) return { ok: false, code: "CONFLICT" };
  const others = waiting.filter((entry) => entry.path !== path);
  const expired = (state?.pending?.length ?? 0) !== waiting.length;
  let next = others;
  if (base !== "inherit") {
    if (had === undefined && others.length >= PENDING_MAX) return { ok: false, code: "PENDING_FULL" };
    next = [...others, { path, kind: args.kind ?? "file", base, at: now }];
  } else if (had === undefined && !expired) {
    return { ok: true, version };
  }
  const nextVersion = version + 1;
  if (state === null) await ctx.db.insert("nodeAccessState", { workspaceId, version: nextVersion, orphans: [], pending: next });
  else await ctx.db.patch(state._id, { version: nextVersion, pending: next });
  await putAccessVersion(ctx, workspaceId, nextVersion);
  return { ok: true, version: nextVersion };
}

/**
 * Keep notes about to arrive private, in rows mode: a move from another workspace lands each note at a path with no
 * row yet, and its row is born private (`pendingAccess.ts`). A path that already has a row is left alone, since the
 * landing refuses it. `false` when the pending list is full: the caller must not land anything then.
 */
export async function pendPrivateArrivals(ctx: MutationCtx, workspaceId: Id<"workspaces">, paths: readonly string[]): Promise<boolean> {
  for (const path of paths) {
    const row = await nodeAt(ctx.db, workspaceId, path);
    if (row !== null) continue;
    const state = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const answer = await setPendingAccess(ctx, { workspaceId, path, base: "private", kind: "file" } as SetAccessArgs, state);
    if (!answer.ok) return false;
  }
  return true;
}

/** The token a grant is audited by: its kind, its id and its role. An email is audited only as its SHA-256. */
async function auditToken(grant: { kind: string; userId?: string; groupId?: string; email?: string; role: string }): Promise<string> {
  let id: string;
  if (grant.kind === "email") {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode((grant.email ?? "").toLowerCase()));
    id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } else {
    id = grant.userId ?? grant.groupId ?? "";
  }
  return `${grant.kind}:${id}:${grant.role}`;
}

/** Set one row's base and list, from the version the caller read (`expectedVersion`, when given). */
export async function setAccessRow(ctx: MutationCtx, args: SetAccessArgs): Promise<SetAccessAnswer> {
  const { workspaceId, path, base, actor } = args;
  // Refused before anything is read or written: a list over the cap is never partly applied.
  const listed = args.grantees === undefined || args.grantees === "inherit" ? 0 : args.grantees.length;
  if (listed > MAX_GRANTEES) return { ok: false, code: "INVALID" };
  // Group Tex's chat homes are set by Tex alone, an owner's hand included (`sealedChats.ts`).
  if (await sealedChange(ctx, workspaceId, [path], actor.clientId)) return { ok: false, code: "FORBIDDEN" };

  // Nobody but the person and their Tex writes in a personal workspace's Tex folder: a team base there, pending or
  // not, would open it to the workspace's editors, so it is refused as an edit grant is.
  if (base === "team" && texTeamRefused(path, await texFolderOf(ctx, workspaceId), base)) return { ok: false, code: "FORBIDDEN" };

  const row = await nodeAt(ctx.db, workspaceId, path);

  const state = await ctx.db
    .query("nodeAccessState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (args.expectedRow === undefined && args.expectedVersion !== undefined && args.expectedVersion !== (state?.version ?? 0)) {
    return { ok: false, code: "CONFLICT" };
  }
  // The caller read this path as `team`: written only while it still reads so, in this same mutation.
  if (args.saw === "team") {
    const { rules, overrides } = renderAccess(await scanAccessRows(ctx, workspaceId), "member");
    const waits = row === null && livePending(state?.pending, Date.now()).some((entry) => entry.path === path && entry.base === "private");
    if (waits || effectiveVisibility(row?.path ?? path, rules, overrides) !== "team") return { ok: false, code: "CONFLICT" };
  }
  if (row === null) return await setPendingAccess(ctx, args, state);

  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", row._id))
    .collect();
  // The row as held now against the row the caller read, in this same mutation (one transaction), so no other write
  // lands between the compare and the write below.
  if (args.expectedRow !== undefined && args.expectedRow !== rowFingerprint(row, grants)) return { ok: false, code: "CONFLICT" };
  // A given list, `[]` included, replaces the owner's. Without one, only a base of `inherit` replaces it (with none):
  // inherit means "as the parent", so a list left behind would be a hidden grant. private <-> team keeps the list.
  const replaces = args.grantees !== undefined || base === "inherit";
  const wanted = await wantedOf(ctx, workspaceId, args.grantees === undefined || args.grantees === "inherit" ? [] : args.grantees);
  if (wanted === null) return { ok: false, code: "NOT_FOUND" };
  // Nobody but the person and their Tex writes in a personal workspace's Tex folder: an edit grant there is refused.
  if (wanted.some((grant) => grant.role === "edit") && (await texFolderEditRefused(ctx, workspaceId, path, wanted))) return { ok: false, code: "FORBIDDEN" };
  if (replaces && listDiffers(grants, wanted) && actor.role !== "owner") return { ok: false, code: "FORBIDDEN" };

  // Every refusal is above this line: a refused change writes nothing, not even the pending entry it would clear.
  const version = await writeRowAccess(ctx, {
    workspaceId,
    path,
    row,
    state,
    base: base === "inherit" ? undefined : base,
    grants,
    replaces,
    wanted,
    actorUserId: actor.userId,
    actorClientId: actor.clientId,
  });
  return { ok: true, version };
}

/** A personal workspace's Tex folder, or `null` (a shared workspace has none). */
async function texFolderOf(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<string | null> {
  const workspace = await ctx.db.get(workspaceId);
  return workspace?.kind === "personal" ? await texFolderPath(ctx.db, workspaceId) : null;
}

/** Whether an edit grant on `path` would reach inside this personal workspace's Tex folder (`texFolderEdit.cjs`). */
async function texFolderEditRefused(ctx: MutationCtx, workspaceId: Id<"workspaces">, path: string, wanted: readonly Wanted[]): Promise<boolean> {
  return texEditRefused(path, await texFolderOf(ctx, workspaceId), wanted);
}

/** One row's base and owner's list as a fingerprint (`accessRowFingerprint.cjs`); shares are not the owner's list. */
export function rowFingerprint(row: Doc<"nodes">, grants: readonly Doc<"nodeAccess">[]): string {
  return accessRowFingerprint(row.access?.base ?? null, granteesOf(grants.filter((grant) => grant.source !== "share")));
}

/** Whether a list write changes who holds what, by grantee and role. Shares are not the owner's list and never count. */
export function listDiffers(grants: readonly Doc<"nodeAccess">[], wanted: readonly Wanted[]): boolean {
  const held = grants.filter((grant) => grant.source !== "share");
  const before = held.map(keyOf).sort().join("|");
  const after = wanted.map((grant) => keyOf({ granteeKind: grant.kind, granteeUserId: grant.granteeUserId, granteeGroupId: grant.granteeGroupId, granteeEmail: grant.granteeEmail, role: grant.role })).sort().join("|");
  return before !== after;
}

/** One row's access write, decided by the caller (`setAccessRow`, or the object's mirror in `objectAccessMirror.ts`). */
export interface RowAccessWrite {
  workspaceId: Id<"workspaces">;
  path: string;
  row: Doc<"nodes">;
  /** `nodeAccessState` as read in this transaction, `null` for a workspace with none yet. */
  state: Doc<"nodeAccessState"> | null;
  /** The row's base after the write; `undefined` clears it, so the row inherits. */
  base: "private" | "team" | undefined;
  /** Every grant the row holds, shares included. */
  grants: readonly Doc<"nodeAccess">[];
  /** A given list replaces the owner's (its held non-share grants go); otherwise only the derived grants go. */
  replaces: boolean;
  /** The owner's list after the write. */
  wanted: readonly Wanted[];
  actorUserId?: Id<"users">;
  actorClientId?: string;
}

/**
 * The write behind every row access change: the row's base, the owner's list, the `access.list` audit row when the
 * list changed, and the readers' side effects. A grant the change leaves as it was keeps who gave it and when; a new
 * one, or one at another role, takes this actor and the time now. Returns the `nodeAccessState.version` `refreshSnapshot` wrote.
 */
export async function writeRowAccess(ctx: MutationCtx, write: RowAccessWrite): Promise<number> {
  const { workspaceId, path, row, state, base, replaces, wanted, actorUserId, actorClientId } = write;
  const held = write.grants.filter((grant) => grant.source !== "share");
  // A row stands at the path now: an access still waiting for it is answered by the row's own base from here on.
  if (state !== null && state.pending?.some((entry) => entry.path === path)) {
    await ctx.db.patch(state._id, { pending: state.pending.filter((entry) => entry.path !== path) });
  }
  // Who could see the path before, for the tree hint below: a narrowing is news to the readers who lose it.
  const seenBefore = await rulesForReaders(ctx, workspaceId, "member");
  if (row.access?.base !== base) {
    await ctx.db.patch(row._id, { access: base === undefined ? undefined : { base } });
  }
  // A replaced list drops the owner's grants and the derived ones; a kept list drops only the derived ones.
  // A share is left as it is.
  for (const grant of held) {
    if (replaces || grant.source === "privacy.md") await ctx.db.delete(grant._id);
  }
  const now = Date.now();
  const before = new Map<string, { by?: Id<"users">; at: number }>();
  for (const grant of held) if (!before.has(keyOf(grant))) before.set(keyOf(grant), { by: grant.grantedBy, at: grant.at });
  for (const grant of wanted) {
    const given = grant.given ?? before.get(keyOf({ ...grant, granteeKind: grant.kind })) ?? { by: actorUserId, at: now };
    await ctx.db.insert("nodeAccess", {
      workspaceId,
      nodeId: row._id,
      granteeKind: grant.kind,
      granteeUserId: grant.granteeUserId,
      granteeGroupId: grant.granteeGroupId,
      granteeEmail: grant.granteeEmail,
      role: grant.role,
      grantedBy: given.by,
      at: given.at,
      source: "owner",
    });
  }

  if (replaces && listDiffers(held, wanted)) {
    const heldTokens = await Promise.all(
      held.map((grant) => auditToken({ kind: grant.granteeKind, userId: grant.granteeUserId, groupId: grant.granteeGroupId, email: grant.granteeEmail, role: grant.role })),
    );
    const wantedTokens = await Promise.all(
      wanted.map((grant) => auditToken({ kind: grant.kind, userId: grant.granteeUserId, groupId: grant.granteeGroupId, email: grant.granteeEmail, role: grant.role })),
    );
    const heldSet = new Set(heldTokens);
    const wantedSet = new Set(wantedTokens);
    const added = [...new Set(wantedTokens.filter((token) => !heldSet.has(token)))];
    const removed = [...new Set(heldTokens.filter((token) => !wantedSet.has(token)))];
    await recordAudit(ctx, {
      workspaceId,
      actorUserId,
      actorClientId,
      action: "access.list",
      details: {
        nodeId: String(row._id),
        addedCount: added.length,
        removedCount: removed.length,
        added: added.join(","),
        removed: removed.join(","),
      },
    });
  }

  // A narrowing the published site reaches withholds its menu until the index is rebuilt, as a `privacy.md`
  // change did (`markWebsiteAfterOperation`); every access writer comes through here.
  await recordRouteChangeAtHandler(ctx, { workspaceId, paths: [path], unsafe: true });
  const version = await refreshSnapshot(ctx, workspaceId);
  // The tree hint (`treeSignals.ts`) of everyone who could see the path before or can now, as a rules write told them
  // (`audiencesForChange`): their open trees walk again, and a note narrowed away from them leaves it.
  const seenAfter = await rulesForReaders(ctx, workspaceId, "member");
  await stampTreeAudiences(ctx, workspaceId, [
    ...treeAudiences([path], seenBefore.rules, seenBefore.overrides),
    ...treeAudiences([path], seenAfter.rules, seenAfter.overrides),
  ]);
  return version;
}

/**
 * A note or folder moved from a narrower place into a folder open to the whole
 * team keeps its narrowing (`movePrivacy.ts`,
 * `carriedRules`): the moved row itself gets base `private`, which the file
 * carried as a private rule at the new name. Written at the old path, before the rows move,
 * so the move carries it; an undone move keeps it, which is only ever narrower.
 *
 * Nothing else is rewritten: a row with its own base keeps it, as the file
 * kept an explicit exception, and a child that inherits follows its parent.
 *
 * Each move in turn, in one transaction. The rows are read once and read again only after a move narrowed one, so each
 * is judged by the rules the moves before it left, without a scan of the workspace's rows per note (a batch of 20 read
 * them 20 times, 2026-10-26). What each does is `moveOutcome` (`apps/mcp/src/privacy/landing.js`): one its mover may
 * not make answers its code, with nothing written.
 */
export interface NarrowUndo {
  rowId: Id<"nodes">;
  kind: "narrow" | "pin";
  /** The row's own access before the narrowing; `null` when it had none (inherit). */
  previousAccess: { base: "private" | "team" } | null;
}

interface NarrowAction {
  kind: "narrow" | "pin";
  rowId: Id<"nodes">;
  /** For a carry pin: the deciding folder's path in the simulated tree, and its token. */
  decidingPath?: string;
  decidingToken?: string;
  previousAccess: { base: "private" | "team" } | null;
  moveIndex: number;
}

function relocateSimRows(rows: AccessRow[], from: string, to: string): void {
  const moved = new Set<AccessRow>();
  for (const row of rows) {
    if (row.path === from) row.path = to;
    else if (row.path.startsWith(`${from}/`)) row.path = `${to}${row.path.slice(from.length)}`;
    else continue;
    moved.add(row);
  }
  // A moved live row supersedes a tombstoned row left at the destination path (the split aside's retired hidden
  // folder): the scan's `onePerPath` keeps the live row, so the simulation must judge the same single row.
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (!moved.has(row) && rows.some((other) => moved.has(other) && other.kind === row.kind && other.path === row.path)) rows.splice(index, 1);
  }
}

function judgedOf(rows: readonly AccessRow[]) {
  return { ...renderAccess(rows, "member"), lists: rows.map((row) => ({ token: row.noteId, grantees: row.grantees })) };
}

/**
 * The same decision as `narrowRowsForMoves`, reporting which move refused, and with `write: false` judging only
 * (nothing written). Every move is judged in order on the access rows as the moves before it leave them: a row
 * moved aside takes its own rule with it, so a visible row landing at the name it vacated is judged against the
 * folder it actually lands in (`archivePath`'s merge), as the workspace object judges it. All moves are judged
 * before anything is written, so a refusal writes nothing at all.
 */
export async function narrowRowsForMovesDetailed(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  moves: readonly { from: string; to: string; carry?: boolean }[],
  mover: { owner: boolean; names: ReadonlySet<string> },
  options: { write?: boolean } = {},
): Promise<{ refusal: MoveRefusal | null; index: number; undoByMove: NarrowUndo[][] }> {
  let rows: AccessRow[] | null = null;
  let judged: ReturnType<typeof judgedOf> | null = null;
  const actions: NarrowAction[] = [];
  const undoByMove: NarrowUndo[][] = moves.map(() => []);
  for (const [index, { from, to, carry }] of moves.entries()) {
    if (rows === null || judged === null) {
      rows = (await scanAccessRows(ctx, workspaceId)).map((row) => ({ ...row, grantees: [...row.grantees] }));
      judged = judgedOf(rows);
    }
    const { rules, overrides, lists } = judged;
    const was = effectiveVisibility(from, rules, overrides);
    const there = visibilityOf(to, rules);
    // Every move relocates the access rows it carries, whether or not it pins anything.
    const relocate = () => {
      relocateSimRows(rows!, from, to);
      judged = judgedOf(rows!);
    };
    if (carry === true) {
      // A hidden row carried by a whole-folder archive keeps the access it had under a folder left behind, with its
      // own copy written before the move. Not a permission question: its mover never chose it, and nobody gains or
      // loses access (`pinCarriedAccess` in the workspace object's `accessMove.js` does the same).
      if (was === there || was === "team" || there === "private") {
        relocate();
        continue;
      }
      const row = await nodeAt(ctx.db, workspaceId, from);
      if (row === null) {
        relocate();
        continue;
      }
      // Its own setting (base or list) already travels with the row's id; only a row that inherited one needs a copy.
      if (row.access !== undefined || rows.some((entry) => entry.path === from && entry.kind === row.kind)) {
        relocate();
        continue;
      }
      const deciding = rows
        .filter((entry) => entry.kind === "folder" && (entry.path === from || from.startsWith(`${entry.path}/`)) &&
          ((entry.base !== undefined && entry.base !== "team") || entry.grantees.length > 0))
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (deciding === undefined) {
        relocate();
        continue;
      }
      // A pinned row has no own access record yet (`row.access !== undefined` skipped above).
      const previousAccess = null;
      actions.push({ kind: "pin", rowId: row._id, decidingPath: deciding.path, decidingToken: deciding.noteId, previousAccess, moveIndex: index });
      undoByMove[index]!.push({ rowId: row._id, kind: "pin", previousAccess });
      const token = row.noteId ?? String(row._id);
      relocateSimRows(rows, from, to);
      rows.push({ path: to, noteId: token, kind: row.kind, base: "private", grantees: [...deciding.grantees] });
      judged = judgedOf(rows);
      continue;
    }
    const outcome = moveOutcome(was, there, lists, mover);
    if (outcome !== null) {
      const row = await nodeAt(ctx.db, workspaceId, from);
      // Its own access goes with it, so nobody is refused it; one with a list and no base is still written down as private.
      if (row === null || row.access?.base === "private" || (outcome !== "narrow" && was === `@#${row.noteId}`)) {
        relocate();
        continue;
      }
      // The first row that needs it stops the rest, so nothing has been written.
      if (outcome !== "narrow") return { refusal: outcome, index, undoByMove: moves.map(() => []) };
      const previousAccess = row.access === undefined ? null : { base: row.access.base };
      actions.push({ kind: "narrow", rowId: row._id, previousAccess, moveIndex: index });
      undoByMove[index]!.push({ rowId: row._id, kind: "narrow", previousAccess });
      const token = row.noteId ?? String(row._id);
      const existing = rows.find((entry) => entry.path === from && entry.kind === row.kind && entry.noteId === token);
      if (existing !== undefined) existing.base = "private";
      else rows.push({ path: from, noteId: token, kind: row.kind, base: "private", grantees: [] });
    }
    relocate();
  }
  if (options.write === false || actions.length === 0) return { refusal: null, index: -1, undoByMove };
  for (const action of actions) {
    await ctx.db.patch(action.rowId, { access: { base: "private" } });
    if (action.kind !== "pin") continue;
    // Copy the deciding folder's grants onto the carried row. It is resolved by token, so a deciding folder moved
    // earlier in the same batch is still found.
    let source = action.decidingPath === undefined ? null : await nodeAt(ctx.db, workspaceId, action.decidingPath);
    if (source === null && action.decidingToken !== undefined) {
      source = await ctx.db
        .query("nodes")
        .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", action.decidingToken))
        .first();
    }
    if (source !== null && source.kind === "folder") {
      const grants = await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", source._id)).take(MAX_GRANTEES);
      for (const grant of grants) {
        await ctx.db.insert("nodeAccess", {
          workspaceId,
          nodeId: action.rowId,
          granteeKind: grant.granteeKind,
          ...(grant.granteeUserId === undefined ? {} : { granteeUserId: grant.granteeUserId }),
          ...(grant.granteeGroupId === undefined ? {} : { granteeGroupId: grant.granteeGroupId }),
          ...(grant.granteeEmail === undefined ? {} : { granteeEmail: grant.granteeEmail }),
          role: grant.role,
          ...(grant.grantedBy === undefined ? {} : { grantedBy: grant.grantedBy }),
          at: grant.at,
          source: "owner",
        });
      }
    }
  }
  await refreshSnapshot(ctx, workspaceId);
  return { refusal: null, index: -1, undoByMove };
}

/** Take back narrowing and pins a refused move or batch rollback wrote, newest first, and refresh the snapshot. */
export async function undoNarrowing(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  undo: readonly NarrowUndo[],
): Promise<void> {
  let changed = false;
  for (const entry of [...undo].reverse()) {
    const row = await ctx.db.get(entry.rowId);
    if (row === null || row.workspaceId !== workspaceId) continue;
    if (entry.kind === "pin") {
      const grants = await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", entry.rowId)).take(MAX_GRANTEES + 100);
      for (const grant of grants) if (grant.source !== "share") await ctx.db.delete(grant._id);
    }
    await ctx.db.patch(entry.rowId, { access: entry.previousAccess ?? undefined });
    changed = true;
  }
  if (changed) await refreshSnapshot(ctx, workspaceId);
}

export async function narrowRowsForMoves(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  moves: readonly { from: string; to: string; carry?: boolean }[],
  mover: { owner: boolean; names: ReadonlySet<string> },
): Promise<MoveRefusal | null> {
  return (await narrowRowsForMovesDetailed(ctx, workspaceId, moves, mover)).refusal;
}

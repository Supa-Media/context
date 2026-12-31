/**
 * What each access table should hold, read from Convex: the rows the copy
 * writes into the objects and the parity check compares them with
 * (`functions/accessObjects.ts`; decided by the owner, 2026-11-01, plan
 * "Access lives in the objects"). The row shapes are the contract's
 * (`apps/mcp/src/workspaceStore/access.js`, `check*Row`), and both sides
 * digest them with its `accessDigest`, which drops `at` and `lastUsedAt`.
 *
 * Workspace object, `workspace:<workspaceId>`: `members` and `invites`.
 * Person object, `workspace:<personalWorkspaceId>`: `reach`, `sharedToMe`
 * and `connections`.
 *
 * `at` is the copy's clock (`now`), so a newer write the object already took
 * is never rolled back. Connections and invites carry hashes (SHA-256 hex),
 * never a token. A row Convex holds that the contract cannot is skipped and
 * counted (`skipped`), never cut short silently.
 */

import { PINNED_CONTEXT_ROLE } from "@context/shared";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { personalWorkspaceOf } from "../faces/people";
import { isPending } from "../invitations/forCaller";
import { isDesktopShellClient } from "../machineGrant";
import { pinnedContextRow } from "../pinnedContext";
import { pinReaderNames } from "../pinnedReaders";
import { liveEntryOf } from "../shares/entryNote";
import { nodePaths, type TreePaths } from "../nodes/paths";
import { ledgerOf, ledgerRows } from "../smallData/forwarding";
import { forwardPath } from "../../../../mcp/src/forwarding.js";
import { sharedWithUser, type ShareEntry } from "../shares/recipients";
import { CONVEX_ONLY_CLIENTS } from "../accessHandOff/record";
import { grantedNamesFor } from "../grantedNames";
import { aliasesField, hostingField } from "../workspaces/aliases";

export type AccessTable = "members" | "invites" | "reach" | "sharedToMe" | "connections";
export const WORKSPACE_TABLES: readonly AccessTable[] = ["members", "invites"];
export const PERSON_TABLES: readonly AccessTable[] = ["reach", "sharedToMe", "connections"];

/** Members read per page: each costs a few reads (names, personal workspace), well inside one query's limits. */
export const MEMBERS_PER_PAGE = 100;
/** The most memberships, grants or invitations one copy reads; past this the copy throws, never cuts short. */
export const ROWS_CAP = 1000;
/** The most grant rows one person's copy walks, texting ones included: well inside one query's read limit. */
export const GRANTS_SCANNED_CAP = 8000;
/** Clients the person object never holds: their checks stay with the control plane (`accessHandOff/record.ts`). */
export const TEXTING_CLIENTS: ReadonlySet<string> = CONVEX_ONLY_CLIENTS;

type Row = Record<string, unknown>;
export interface Rows {
  rows: Row[];
  /** Rows Convex holds that the contract cannot: counted, never written. */
  skipped: number;
}

const capped = <T>(rows: T[], what: string): T[] => {
  if (rows.length > ROWS_CAP) throw new Error(`access rows: too many ${what}`);
  return rows;
};

/**
 * The names of `userId`'s groups in `workspaceId`, sorted. Group names only:
 * the person's own handle is added when a session is built (contract).
 */
export async function groupNames(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">, without?: Id<"workspaceGroups">): Promise<string[]> {
  return (await groupsOf(ctx, workspaceId, userId, without)).groups;
}

/**
 * The groups a queued leave is taking `userId` out of (`accessHandOff/ungroup.ts`). Convex keeps their rows until the
 * object has taken it, and a row sent meanwhile with the group still on it is newer than the leave's own, which the
 * object would then drop: they would keep the group there for good.
 */
async function leavingGroups(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<Set<Id<"workspaceGroups">>> {
  const jobs = capped(
    await ctx.db
      .query("accessTakeAways")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(ROWS_CAP + 1),
    "queued leaves",
  );
  return new Set(jobs.flatMap((job) => (job.kind === "ungroup" && job.groupId !== undefined && (job.wholeGroup === true || job.userIds?.includes(userId)) ? [job.groupId] : [])));
}

/** The same groups by name and by id: a grant on a row names a group by its id, and a name can pass to another group. */
export async function groupsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">, without?: Id<"workspaceGroups">): Promise<{ groups: string[]; groupIds: string[] }> {
  const rows = capped(
    await ctx.db
      .query("workspaceGroupMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(ROWS_CAP + 1),
    "group rows",
  );
  const names = new Set<string>();
  const ids = new Set<string>();
  const leaving = await leavingGroups(ctx, workspaceId, userId);
  for (const row of rows) {
    if (row.workspaceId !== workspaceId || row.groupId === without || leaving.has(row.groupId)) continue;
    const group = await ctx.db.get(row.groupId);
    if (group === null || group.workspaceId !== workspaceId) continue;
    names.add(group.name);
    ids.add(String(group._id));
  }
  return { groups: [...names].sort(), groupIds: [...ids].sort() };
}

/** The most row names one reach row carries (`MAX_ROW_NAMES` in `apps/mcp/src/workspaceStore/access.js`). */
export const MAX_ROW_NAMES = 1000;

/**
 * The names `userId` holds in `workspaceId` by a grant on a row (`#<noteId>`, `#<noteId>!edit`), sorted: the row-token
 * part of `grantedNamesFor`, which the control plane's session gives the app's own client. The person object keeps them
 * on the reach row so its session gives the same (2026-11-02: without them the app opened none of a person's Tex chat
 * homes, nor a note shared to them by name). Past `MAX_ROW_NAMES` the copy throws, never cuts short.
 */
export async function rowNamesOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<string[]> {
  const held = (await grantedNamesFor(ctx, workspaceId, userId)).filter((name) => name.startsWith("#")).sort();
  if (held.length > MAX_ROW_NAMES) throw new Error("access rows: too many row names");
  return held;
}

/** One page of `workspaceId`'s members; a member with no personal workspace is skipped. */
export async function membersPage(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  cursor: string | null,
  now: number,
): Promise<Rows & { next: string | null }> {
  const page = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .paginate({ cursor, numItems: MEMBERS_PER_PAGE });
  const rows: Row[] = [];
  let skipped = 0;
  for (const member of page.page) {
    const row = await memberRow(ctx, member, now);
    if (row === null) skipped += 1;
    else rows.push(row);
  }
  return { rows, skipped, next: page.isDone ? null : page.continueCursor };
}

/** One member as the workspace object keeps them (leaving out group `without`), or `null` without a personal workspace. */
export async function memberRow(ctx: QueryCtx, member: Doc<"workspaceMembers">, now: number, without?: Id<"workspaceGroups">): Promise<Row | null> {
  const personal = await personalWorkspaceOf(ctx, member.userId);
  if (personal === null) return null;
  return {
    userId: String(member.userId),
    personalWorkspaceId: String(personal._id),
    role: member.role,
    ...(await groupsOf(ctx, member.workspaceId, member.userId, without)),
    at: now,
  };
}

/** One pending invitation as the workspace object keeps it, the link token as its hash. */
export async function inviteRow(invite: Doc<"workspaceInvitations">, now: number): Promise<Row> {
  return {
    id: String(invite._id),
    [invite.inviteeKind]: invite.invitee,
    role: invite.role,
    invitedBy: String(invite.invitedBy),
    expiresAt: invite.expiresAt,
    tokenHash: await hashToken(invite.token),
    at: now,
  };
}

/** Every pending, unexpired invitation to `workspaceId`, the link token as its hash. */
export async function invitesOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, now: number): Promise<Rows> {
  const found = capped(
    await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "pending"))
      .take(ROWS_CAP + 1),
    "invites",
  );
  const rows: Row[] = [];
  for (const invite of found) if (isPending(invite, now)) rows.push(await inviteRow(invite, now));
  return { rows, skipped: 0 };
}

/**
 * Every workspace `userId` is a member of, with their role and their groups
 * there (`groupNames`), and the pinned workspace every account
 * reaches unless they are a real member there (`pinnedContextRow`,
 * `pinReaderNames`): the same set `liveGrants.ts` gives a session today.
 */
export async function reachOf(ctx: QueryCtx, userId: Id<"users">, now: number): Promise<Rows> {
  const memberships = capped(
    await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(ROWS_CAP + 1),
    "memberships",
  );
  const rows: Row[] = [];
  const covered = new Set<Id<"workspaces">>();
  for (const membership of memberships) {
    const workspace = await ctx.db.get(membership.workspaceId);
    if (workspace === null) continue;
    covered.add(workspace._id);
    const rowNames = await rowNamesOf(ctx, workspace._id, userId);
    rows.push({
      workspaceId: String(workspace._id),
      slug: workspace.slug.toLowerCase(),
      ...aliasesField(workspace),
      ...hostingField(workspace),
      kind: workspace.kind,
      role: membership.role,
      groups: await groupNames(ctx, workspace._id, userId),
      ...(rowNames.length > 0 ? { rowNames } : {}),
      pinned: false,
      at: now,
    });
  }
  const pinned = await pinnedContextRow(ctx, covered);
  if (pinned !== null) {
    rows.push({
      workspaceId: String(pinned.workspaceId),
      slug: pinned.slug.toLowerCase(),
      kind: pinned.kind,
      role: PINNED_CONTEXT_ROLE,
      groups: (await pinReaderNames(ctx, pinned.workspaceId, userId)) ?? [],
      pinned: true,
      at: now,
    });
  }
  return { rows, skipped: 0 };
}

/** The parity log is public. Its fields come only from this fixed vocabulary.
 * Each unrepresentable inbox entry contributes to exactly one counter.
 */
export function inboxSkipCounts() {
  return {
    grantUnavailable: 0, grantChanged: 0, grantFileWithoutId: 0,
    shareHiddenByLedger: 0, shareForwardTargetMissing: 0,
    shareStampedTargetMissing: 0, shareUnstampedTargetMissing: 0,
    shareTargetGone: 0, shareKindChanged: 0, shareFileWithoutId: 0, shareIdChanged: 0,
  };
}

/**
 * What the "Shared with me" screen lists for `userId` (`sharedWithUser`), as
 * locators: a note by its id, a folder by its tree row's id. A by-name share
 * carries no role, so it is `view`; a grant's role is its row's.
 */
export async function sharedToMeOf(ctx: QueryCtx, userId: Id<"users">, now: number): Promise<Rows & { skippedByReason?: ReturnType<typeof inboxSkipCounts> }> {
  const reasons = inboxSkipCounts();
  const entries = new Map<object, ShareEntry>();
  const nodes = new Map<object, Id<"nodes">>();
  const items = await sharedWithUser(ctx, userId, now, undefined, { entries, nodes });
  const trees = new Map<Id<"workspaces">, TreePaths>();
  const ledgers = new Map<Id<"workspaces">, ReturnType<typeof ledgerOf>>();
  const rows: Row[] = [];
  const seen = new Set<string>();
  const push = (row: Row, key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };
  for (const item of items) {
    const from = item.workspaceId;
    if (item.kind === "grant") {
      // outsiderGrantsFor already validated the live node. A folder
      // without a note id is named by its row id, never by its path.
      const nodeId = nodes.get(item);
      if (!nodeId) throw new Error("Missing granted entry");
      const node = await ctx.db.get(nodeId);
      if (!node || node.workspaceId !== from || node.goneAt !== undefined) {
        reasons.grantUnavailable++;
        continue;
      }
      if (node.kind !== item.itemKind || (node.noteId ?? node._id) !== item.noteId) {
        reasons.grantChanged++;
        continue;
      }
      if (node.kind === "file" && !node.noteId) {
        reasons.grantFileWithoutId++;
        continue;
      }
      const role = await grantRole(ctx, nodeId, userId);
      const locator = item.itemKind === "folder" ? { folder: String(nodeId) } : { noteId: item.noteId };
      push({ fromWorkspaceId: String(from), ...locator, role, ...displayOf(item, "grant"), at: now }, `${from}:${JSON.stringify(locator)}`);
      continue;
    }
    const tree = trees.get(from) ?? await nodePaths(ctx.db, from);
    trees.set(from, tree);
    // Follow the same stable id or forwarding ledger as a share read.
    // A replacement at the minted path must never inherit the locator.
    const share = entries.get(item);
    if (!share) throw new Error("Missing shared entry");
    const entry = await liveEntryOf(ctx.db, share);
    let path: string | null = entry.path;
    if (!entry.byId) {
      const ledger = ledgers.get(from) ?? ledgerOf(await ledgerRows(ctx.db, from));
      ledgers.set(from, ledger);
      path = forwardPath(ledger, entry.path);
    }
    if (path === null) {
      reasons.shareHiddenByLedger++;
      continue;
    }
    // As in tree.liveAt, refuse a tombstone. Distinguish it from a missing row.
    const node = await tree.rowAt(path);
    const forwarded = !entry.byId && path !== entry.path;
    if (!node) {
      if (forwarded) reasons.shareForwardTargetMissing++;
      else if (share.entryNoteId === undefined) reasons.shareUnstampedTargetMissing++;
      else reasons.shareStampedTargetMissing++;
      continue;
    }
    if (node.goneAt !== undefined) {
      reasons.shareTargetGone++;
      continue;
    }
    if (node.kind !== (share.entryKind === "folder" ? "folder" : "file")) {
      reasons.shareKindChanged++;
      continue;
    }
    if (node.kind === "file" && !node.noteId) {
      reasons.shareFileWithoutId++;
      continue;
    }
    // Legacy moves could re-id a note. Only an explicit forwarding
    // to another path can establish continuity for a changed id.
    if (!forwarded && share.entryNoteId !== undefined && node.noteId !== share.entryNoteId) {
      reasons.shareIdChanged++;
      continue;
    }
    const locator = node.kind === "folder" ? { folder: String(node._id) } : { noteId: node.noteId as string };
    push({ fromWorkspaceId: String(from), ...locator, role: "view", ...displayOf(item, "share"), at: now }, `${from}:${JSON.stringify(locator)}`);
  }
  const skipped = Object.values(reasons).reduce((total, count) => total + count, 0);
  return { rows, skipped, ...(skipped > 0 ? { skippedByReason: reasons } : {}) };
}

/**
 * What the Shared with me list shows beside a row, display only (projects/off-convex, step 2): who shared it, when,
 * and whether it came by a share or a grant. Never a token (`access.js` `checkSharedRow` refuses one).
 */
function displayOf(item: { sharedBy?: unknown; createdAt?: unknown }, via: "share" | "grant"): Row {
  return {
    ...(typeof item.sharedBy === "string" && item.sharedBy !== "" ? { sharedBy: item.sharedBy } : {}),
    ...(typeof item.createdAt === "number" && Number.isSafeInteger(item.createdAt) && item.createdAt >= 0 ? { sharedAt: item.createdAt } : {}),
    via,
  };
}

/** The strongest role a row grants `userId` directly: `edit` if any grant on it says so, else `view`. */
async function grantRole(ctx: QueryCtx, nodeId: Id<"nodes">, userId: Id<"users">): Promise<"view" | "edit"> {
  const grants = capped(
    await ctx.db
      .query("nodeAccess")
      .withIndex("by_node", (q) => q.eq("nodeId", nodeId))
      .take(ROWS_CAP + 1),
    "grants on one row",
  );
  return grants.some((grant) => grant.granteeUserId === userId && grant.role === "edit") ? "edit" : "view";
}

/**
 * `userId`'s AI client connections, active and revoked (a revoked one is kept
 * so a reused refresh token is still named). Tex group chats' grants and
 * Context's background clients are never copied (`record.ts`). A grant whose access token was
 * never minted has `tokenHash: null`; one with no expiry has `expiresAt: 0`.
 */
export async function connectionsOf(ctx: QueryCtx, userId: Id<"users">, now: number): Promise<Rows> {
  const names = new Map<string, { name: string | null; machine: boolean }>();
  const rows: Row[] = [];
  let skipped = 0;
  let scanned = 0;
  // Texting grants are minted per turn and can far outnumber a person's clients, so they are walked past, not capped on.
  for await (const grant of ctx.db.query("oauthGrants").withIndex("by_user", (q) => q.eq("userId", userId)) as AsyncIterable<Doc<"oauthGrants">>) {
    scanned += 1;
    if (scanned > GRANTS_SCANNED_CAP) throw new Error("access rows: too many grants to walk");
    if (grant.texGroup !== undefined || TEXTING_CLIENTS.has(grant.clientId)) continue;
    if (rows.length >= ROWS_CAP) throw new Error("access rows: too many grants");
    if (grant.scopes.length === 0) {
      skipped += 1;
      continue;
    }
    if (!names.has(grant.clientId)) {
      const client = await ctx.db
        .query("oauthClients")
        .withIndex("by_clientId", (q) => q.eq("clientId", grant.clientId))
        .first();
      names.set(grant.clientId, { name: client?.clientName ?? null, machine: client !== null && isDesktopShellClient(client) });
    }
    rows.push(connectionRow(grant, names.get(grant.clientId) ?? { name: null, machine: false }, await signInEndsOf(ctx, grant), now));
  }
  return { rows, skipped };
}

/** When the sign-in that made a grant runs out: 0 when it is over already, null for a grant no sign-in of ours made. */
export async function signInEndsOf(ctx: QueryCtx, grant: Doc<"oauthGrants">): Promise<number | null> {
  return grant.authSessionId === undefined ? null : ((await ctx.db.get(grant.authSessionId))?.expirationTime ?? 0);
}

/** One grant as its person object keeps it (`apps/mcp/src/workspaceStore/access.js` `checkConnectionRow`). */
export function connectionRow(grant: Doc<"oauthGrants">, client: { name: string | null; machine: boolean }, signInEnds: number | null, now: number): Row {
  return {
    grantId: String(grant._id),
    clientId: grant.clientId,
    clientName: client.name,
    workspaceId: String(grant.workspaceId),
    scopes: [...grant.scopes],
    tokenHash: grant.hashedAccessToken ?? null,
    refreshHash: grant.hashedRefreshToken,
    previousRefreshHash: grant.previousHashedRefreshToken ?? null,
    expiresAt: grant.accessTokenExpiresAt ?? 0,
    status: grant.status,
    lastUsedAt: grant.lastUsedAt ?? null,
    createdAt: grant.createdAt,
    machine: client.machine,
    signIn: grant.authSessionId === undefined ? null : String(grant.authSessionId),
    signInEnds,
    at: now,
  };
}

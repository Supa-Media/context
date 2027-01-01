/**
 * The control plane's tree reads, answered by the workspace object where the workspace's notes live there (home
 * `object`; `docs/decisions/storage-and-credentials/object-row-writes.md`, "Readers move off Convex's tables").
 *
 * `servedNodesStore` is the one store every console tree read pages (the file list, the walk, note and folder paths,
 * the map, a folder's notes, the chaos score, folder icons) and the gateway's manifest and facts. For such a
 * workspace it pages the object's live file rows (`ws.rows.files`, through the door) and judges them by the rules the
 * object holds for the reader's audience, so none of those reads opens `nodes`, `nodeAccess`, `nodeAccessState` or
 * `nodeTrees`. Privacy is still decided by the unchanged callers with `canSee`, over this mirror.
 *
 * It answers `null` where it cannot be the whole answer, and the caller answers not served: no copy is read in its
 * place. That is: the workspace is not on its object, the gateway is unreachable from this deployment, a waiting push may narrow what a reader
 * sees, replace the tree, or clear the binding (`workspaceObjectPush.treeReadsWait`), a chunked move is being drawn
 * over Convex's rows (`nodeRowMoves.drawn`, folded there and nowhere else), or the object is behind (a mark is open:
 * a narrowing Convex already took may not have landed). A content edit still
 * waiting in the outbox is read here: the object holds the notes, and a scan of every node document for that edit
 * was most of `nodes.listLive`. A page that finds the object behind part way through a walk fails the walk rather
 * than mix the two.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { FileStore } from "../fileOps/store";
import { consoleWorkspaceClient, type WorkspaceObjectClient } from "../workspaceObjects/door";
import { nodesPagedStore, type NodePage } from "./manifestStore";
import { rowsEtag } from "./readerRules";
import type { Audience } from "./rowAccess";
import type { NodeRow, PrivacyMirror } from "./table";

type HeldRules = { etag?: string; accessVersion?: number; folders: { prefix: string; visibility: string }[]; notes: { path: string; visibility: string }[] };
type FilesAnswer = {
  supportsLevel?: boolean;
  served?: boolean;
  behind?: boolean;
  rows?: Array<{ path: string; etag: string | null; size: number | null; uploaded: number | null; noteId: string | null }>;
  cursor?: string | null;
  rules?: HeldRules | null;
};

/** Raised by a page that found the object behind after the walk began: the walk fails rather than mix two states. */
export class ObjectTreeBehind extends Error {
  constructor() {
    super("the workspace object fell behind during this read");
  }
}

/** The held rules as a reader's mirror, exactly as `readerRules.readerMirror` renders Convex's rows. */
export function mirrorOfHeld(held: HeldRules): PrivacyMirror {
  const folders = held.folders
    .map((rule) => ({ prefix: rule.prefix, visibility: rule.visibility }))
    .sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
  const notes = held.notes
    .map((rule) => ({ path: rule.path, visibility: rule.visibility }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { etag: rowsEtag(folders, notes), invalid: false, folders, notes, rows: true };
}

function wellFormed(answer: FilesAnswer | null | undefined): answer is Required<Pick<FilesAnswer, "rows" | "rules">> & FilesAnswer {
  return (
    answer?.served === true &&
    Array.isArray(answer.rows) &&
    answer.rules !== null &&
    typeof answer.rules === "object" &&
    Array.isArray(answer.rules.folders) &&
    Array.isArray(answer.rules.notes)
  );
}

function nodeRowOf(row: NonNullable<FilesAnswer["rows"]>[number]): NodeRow {
  return {
    path: row.path,
    ...(row.etag === null ? {} : { etag: row.etag }),
    ...(row.size === null ? {} : { size: row.size }),
    ...(row.uploaded === null ? {} : { uploaded: row.uploaded }),
    ...(row.noteId === null ? {} : { noteId: row.noteId }),
  } as NodeRow;
}

/** `caller`: the door label this read is counted under (`tree` by default), so which reader walks the tree shows by name. */
type Options = {
  client?: WorkspaceObjectClient | null;
  caller?: string;
  /**
   * The read is a writer's own, of names inside its operation (`treeNames.ts`). A write that may narrow opens a mark in
   * the object first (`lib/rowWatch/objectFirst.ts`), so the object is `behind` for as long as the writer works: refusing
   * it then refused every such write. The writer judges each name by the rules its operation loaded, never by these.
   */
  writing?: boolean;
  /**
   * Only the rules are read, so a chunked move being drawn over Convex's rows does not matter: the object's rules speak
   * of the object's own rows. Refusing them for it would refuse the very request that resumes a stalled move.
   */
  rulesOnly?: boolean;
};

/**
 * The object's client where it may answer this workspace's tree reads now, or `null` where it may not (see the
 * header). Its own answer can still say `behind`, which the caller treats the same way.
 */
export async function objectTreeClient(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  options: Options = {},
): Promise<WorkspaceObjectClient | null> {
  // Both questions are asked at once: each is a round trip, and every folder page waits on both
  // (owner, 2026-11-24: the Areas page took seconds to draw).
  // Settled, not raced: a workspace not on its object answers from its home alone, as it always did, whatever
  // the other says; one on it is refused by it failing, as before.
  const [home, waits] = await Promise.allSettled([
    ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId }).catch(() => null),
    // A change Convex committed and the object has not taken yet. A narrowing, a whole-tree push, an unmarked
    // narrowing, or a binding clear: the object's rows may show what that change takes away, so the read is refused.
    // A content edit still waiting is not one of those. The object already holds the notes, and scanning every
    // node document to show one edit was most of `nodes.listLive`'s bytes (137 GB, Oct 18 to Nov 17).
    ctx.runQuery(internal.functions.workspaceObjectPush.treeReadsWait, { workspaceId }),
  ]);
  if (home.status !== "fulfilled" || home.value !== "object") return null;
  const client = options.client !== undefined ? options.client : consoleWorkspaceClient(ctx, workspaceId, { caller: options.caller ?? "tree" });
  if (client === null) return null;
  if (waits.status === "rejected") throw waits.reason;
  if (waits.value) return null;
  return client;
}

/** The rules the object holds for an audience, or `null` where it cannot say now (see the header): never Convex's in their place. */
export async function objectRules(ctx: ActionCtx, workspaceId: Id<"workspaces">, audience: Audience): Promise<Required<HeldRules> | null> {
  const client = await objectTreeClient(ctx, workspaceId, { caller: "rules", rulesOnly: true });
  if (client === null) return null;
  let answer: FilesAnswer;
  try {
    answer = (await client.rows.files({ limit: 1, audience, rulesOnly: true })) as FilesAnswer;
  } catch {
    return null;
  }
  if (answer?.behind === true || !wellFormed(answer)) return null;
  return answer.rules as Required<HeldRules>;
}

/** One row's base, as a file operation's own rule or the product sets it: never a list, and never anybody's name. */
export type TierChange = {
  path: string;
  base: "private" | "team" | "inherit";
  kind?: "file" | "folder";
  expectedVersion?: number;
  /** Written only while the row still reads as this (`accessRowFingerprint.cjs`). */
  expectedRow?: string;
  saw?: "team";
};
export type TierAnswer = { ok: true; version: number } | { ok: false; code?: string };

/**
 * Set a row's base in the workspace object (`ws.write.access`), for its owner: the operation was authorized before it
 * got here. A path with no row yet keeps it for the row it will have. Throws where the object does not answer.
 */
export async function objectSetTier(ctx: ActionCtx, workspaceId: Id<"workspaces">, change: TierChange): Promise<TierAnswer> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "tier" });
  if (client === null) throw new Error("the workspace object cannot be reached");
  const workspaceKind = await ctx.runQuery(internal.functions.vaultPeople.workspaceKind, { workspaceId });
  const answer = (await client.write.access({ ...change, workspaceKind, actor: { role: "owner" } })) as { ok?: boolean; version?: number; code?: string };
  return answer?.ok === true ? { ok: true, version: answer.version ?? 0 } : { ok: false, code: answer?.code ?? "FORBIDDEN" };
}

/** The object's tree as a served store, or `null` where it cannot answer (see the header). */
export async function objectServedStore(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  base: FileStore,
  audience: Audience = "member",
  options: Options = {},
): Promise<FileStore | null> {
  const client = await objectTreeClient(ctx, workspaceId, options);
  if (client === null) return null;
  const writing = options.writing === true ? { writing: true } : {};
  let first: FilesAnswer;
  try {
    first = (await client.rows.files({ limit: 1, audience, rulesOnly: true, ...writing })) as FilesAnswer;
  } catch {
    return null;
  }
  if ((first?.behind === true && options.writing !== true) || !wellFormed(first)) return null;
  const mirror = mirrorOfHeld(first.rules as HeldRules);
  const page: NodePage = async (after, limit, root) => {
    const answer = (await client.rows.files({
      limit,
      audience,
      compact: true,
      ...writing,
      ...(after === undefined ? {} : { after }),
      ...(root === undefined ? {} : { root }),
    })) as FilesAnswer;
    if ((answer?.behind === true && options.writing !== true) || !wellFormed(answer)) throw new ObjectTreeBehind();
    return { rows: answer.rows.map(nodeRowOf), cursor: answer.cursor ?? null };
  };
  const level: NodePage = async (after, limit, prefix = "") => {
    const answer = (await client.rows.level({ prefix, after, limit, ...writing })) as FilesAnswer;
    if (answer?.served !== true || (answer.behind === true && options.writing !== true) || !Array.isArray(answer.rows)) throw new ObjectTreeBehind();
    return { rows: answer.rows.map(nodeRowOf), cursor: answer.cursor ?? null };
  };
  return nodesPagedStore(base, page, mirror, first.supportsLevel ? level : undefined);
}

/**
 * One folder's listing from the object (`ws.rows.listing`) at the clearance the barrier resolved, as the live tree
 * socket draws it (`apps/convex/__tests__/workspaceObjectListing.test.ts` proves the two listings equal), or `null`
 * where the object cannot answer.
 */
export async function objectFolderListing(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  request: { path: string; scope: "private" | "team"; grantedNames: readonly string[]; audience: Audience },
  options: Options = {},
): Promise<Record<string, unknown> | null> {
  const client = await objectTreeClient(ctx, workspaceId, options);
  if (client === null) return null;
  let answer: { served?: boolean; behind?: boolean; listing?: Record<string, unknown> };
  try {
    answer = (await client.rows.listing({ path: request.path, scope: request.scope, groups: [...request.grantedNames], audience: request.audience })) as typeof answer;
  } catch {
    return null;
  }
  if (answer?.served !== true || answer.behind === true || answer.listing === null || typeof answer.listing !== "object") return null;
  return answer.listing;
}

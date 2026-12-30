/**
 * The keyed rows' functions (`lib/noteIds/keyed.ts` says what the answers
 * are). Internal only: the gateway reaches them through `lib/noteIds/http.ts`,
 * the console through `lib/noteIds/consoleLayer.ts`, and both have already
 * decided who may ask.
 *
 * - `notesFor` answers each path's row, and whether the workspace is keyed.
 *   Unfiltered by `canSee`: the store seam resolves a note's key whoever the
 *   reader is, and the tools decide what a person may see (as with path keys).
 * - `adoptKeyed` gives a note its row at its own id key, when the name is free.
 * - `recordKeyed` and `removeKeyed` move a keyed row's version or retire it, and
 *   only for the key the row holds.
 *
 * All three writes are seam observations (`observe.ts`), so the tree's rules
 * for a keyed row are the ones that already hold: a row is taken, not
 * overwritten, when the name is someone else's.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isPlumbing } from "./lib/privacy";
import { convexNodeTable } from "./lib/nodes/convexTable";
import { applyObservation } from "./lib/nodes/observe";
import { idKeyFor, isNoteId } from "./lib/nodes/noteIds";
import type { Observation } from "./lib/nodes/table";
import { clampAt, entryOf, noteEntryValidator, type NoteEntry } from "./lib/noteIds/keyed";
import { nodeAt } from "./lib/noteIds/state";
import { isTexKeyFor, texHomesFor } from "./lib/noteIds/texHome";
import { canonicalJobPath } from "./lib/nodes/folderJobs";
import { copyStale } from "./lib/nodes/treeCopyStop";
import { movingRowMoves, throughRowMoves } from "./lib/nodes/rowMoveChunks";
import { markNestedSiteWrite } from "./lib/websites/routeChangeAt";
import type { DatabaseReader } from "../_generated/server";
import { located } from "./lib/nodes/paths";

/**
 * The row a keyed path is looked up at: a built-in folder's default name reaches the folder doing that job
 * now (`folderJobs.ts`), and a name a chunked move is carrying reaches the row wherever it is mid-move
 * (`rowMoveChunks.ts`), so a note is found once at either name.
 */
export async function keyedPathOf(
  db: DatabaseReader,
  workspaceId: Id<"workspaces">,
  path: string,
  moving?: Awaited<ReturnType<typeof movingRowMoves>>,
): Promise<string> {
  return await throughRowMoves(db, workspaceId, await canonicalJobPath(db, workspaceId, path), moving);
}

const adoptResultValidator = v.union(
  v.object({ adopted: v.literal(true) }),
  v.object({ adopted: v.literal(false), taken: v.union(noteEntryValidator, v.null()) }),
);

/**
 * What the tree says about each of `paths` (one entry per path with a row,
 * in the order given). `keyed` is always true: every workspace is keyed
 * (2026-10-22), and the gateway refuses an answer without it. INTERNAL.
 */
export const notesFor = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()), requireCurrentCopy: v.optional(v.boolean()) },
  returns: v.object({
    keyed: v.boolean(),
    notes: v.array(noteEntryValidator),
    /** Paths with no live note whose new note would be kept in Tex's Durable Object (`texHome.ts`), with its owner. */
    texHomes: v.array(v.object({ path: v.string(), owner: v.string() })),
  }),
  handler: async (ctx, { workspaceId, paths, requireCurrentCopy }) => {
    // A pending move may need the overlay. Check the copy in the same snapshot as the rows.
    if (requireCurrentCopy && await copyStale(ctx, workspaceId)) throw new Error("Workspace is updating. Try again shortly.");
    return await notesForPaths(ctx, workspaceId, paths);
  },
});

/** `notesFor`'s answer, shared with `/gateway/note-ids/lookup`'s one query (`noteIdsLookup.ts`). */
export async function notesForPaths(ctx: QueryCtx, workspaceId: Id<"workspaces">, paths: string[]) {
  const notes: NoteEntry[] = [];
  const empty: Array<{ asked: string; path: string }> = [];
  const moving = await movingRowMoves(ctx.db, workspaceId);
  for (const asked of [...new Set(paths)]) {
    // A built-in folder's default name reaches the folder doing that job now (`folderJobs.ts`),
    // answered under the path asked, which is the one the caller looks it up by.
    const path = await keyedPathOf(ctx.db, workspaceId, asked, moving);
    const row = await nodeAt(ctx.db, workspaceId, path);
    const entry = row === null ? null : entryOf(row);
    if (entry !== null) notes.push({ ...entry, path: asked });
    if (entry === null || entry.state === "gone") empty.push({ asked, path });
  }
  const homes = await texHomesFor(ctx, workspaceId, empty.map(({ path }) => path));
  const texHomes = empty.flatMap(({ asked, path }) => (homes.has(path) ? [{ path: asked, owner: homes.get(path)! }] : []));
  return { keyed: true as const, notes, texHomes };
}

/** Whether another row of the workspace already holds this note id, at any path. */
async function noteIdHeldElsewhere(ctx: MutationCtx, workspaceId: Id<"workspaces">, noteId: string, path: string): Promise<boolean> {
  const holders = await ctx.db
    .query("nodes")
    .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", noteId))
    .take(2);
  for (const row of holders)
    if ((await located(ctx.db, row))?.path !== path) return true;
  return false;
}

/** A seam observation of one keyed row, at `at`. */
function seamWrite(path: string, at: number, row: { etag: string; size?: number; noteId: string; storageKey: string }): Observation {
  return {
    at,
    rows: [
      {
        path,
        etag: row.etag,
        ...(row.size === undefined ? {} : { size: row.size }),
        keyed: { noteId: row.noteId, storageKey: row.storageKey },
      },
    ],
    gone: [],
  };
}

/**
 * Gives a new note its row, at the id key it was written to. Refused (taken
 * null) unless the note id is a UUIDv7, the key is that id's key for the path,
 * the path is not plumbing, the workspace is keyed, and no other row holds the
 * note id. Otherwise the write is applied, and the answer is read back from the
 * row: adopted only when that row is live, keyed, and this note's. Otherwise
 * `taken` is whatever holds the name (or null, when nothing readable does).
 * INTERNAL.
 */
export const adoptKeyed = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    noteId: v.string(),
    key: v.string(),
    etag: v.string(),
    size: v.optional(v.number()),
    at: v.number(),
  },
  returns: adoptResultValidator,
  handler: async (ctx, args) => await adoptKeyedRow(ctx, args),
});

/** `adoptKeyed`'s rule, for a mutation that gives a note its row as one step of its own (`moveCatchUpRows.ts`). */
export async function adoptKeyedRow(
  ctx: MutationCtx,
  { workspaceId, path: asked, noteId, key, etag, size, at }: {
    workspaceId: Id<"workspaces">;
    path: string;
    noteId: string;
    key: string;
    etag: string;
    size?: number;
    at: number;
  },
): Promise<{ adopted: true } | { adopted: false; taken: NoteEntry | null }> {
  const refused = { adopted: false as const, taken: null };
  const path = await keyedPathOf(ctx.db, workspaceId, asked);
  if (!isNoteId(noteId) || isPlumbing(path)) return refused;
  // A bucket note's id key, or the Tex key of a note made in the Tex folder (`texHome.ts`).
  if (key !== idKeyFor(noteId, path) && !(await isTexKeyFor(ctx, workspaceId, path, noteId, key))) return refused;
  if (await noteIdHeldElsewhere(ctx, workspaceId, noteId, path)) return refused;

  // Two creates for one name can both see no row here (an empty index read takes no OCC write conflict). Touching
  // the workspace row makes them conflict: Convex retries one, and the retry sees the row the other inserted.
  const workspace = await ctx.db.get(workspaceId);
  if (workspace !== null) await ctx.db.patch(workspaceId, { treeAdoptSeq: (workspace.treeAdoptSeq ?? 0) + 1 });

  await applyObservation(convexNodeTable(ctx, workspaceId), seamWrite(path, clampAt(at), { etag, size, noteId, storageKey: key }));
  const row = await nodeAt(ctx.db, workspaceId, path);
  if (row !== null && row.goneAt === undefined && row.storageKey !== undefined && row.noteId === noteId) {
    await markNestedSiteWrite(ctx, workspaceId, path);
    return { adopted: true as const };
  }
  const taken = row === null ? null : entryOf(row);
  return { adopted: false as const, taken: taken === null ? null : { ...taken, path: asked } };
}

/**
 * Records the key's new version of a keyed note: `etag` and `size` of the key,
 * when the live row at `path` is keyed at exactly `key`. Answers whether the
 * row now holds `etag` (an older write, arriving late, leaves it as it was).
 * INTERNAL.
 */
export const recordKeyed = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    path: v.string(),
    key: v.string(),
    etag: v.string(),
    size: v.optional(v.number()),
    at: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => await recordKeyedRow(ctx, args),
});

export type RecordKeyedArgs = {
  workspaceId: Id<"workspaces">;
  path: string;
  key: string;
  etag: string;
  size?: number;
  at: number;
};

/** `recordKeyed`'s body, run with the same ctx by another mutation (`objectRowsMirror.ts`). */
export async function recordKeyedRow(
  ctx: MutationCtx,
  { workspaceId, path: asked, key, etag, size, at }: RecordKeyedArgs,
): Promise<boolean> {
  const path = await keyedPathOf(ctx.db, workspaceId, asked);
  const row = await nodeAt(ctx.db, workspaceId, path);
  if (row === null || row.goneAt !== undefined || row.storageKey !== key || row.noteId === undefined) return false;
  await applyObservation(convexNodeTable(ctx, workspaceId), seamWrite(path, clampAt(at), { etag, size, noteId: row.noteId, storageKey: key }));
  await markNestedSiteWrite(ctx, workspaceId, path);
  return (await nodeAt(ctx.db, workspaceId, path))?.etag === etag;
}

/**
 * Retires a keyed note: its row is gone from `at`, when the live row at `path`
 * is keyed at exactly `key`. Answers whether the row is gone now. INTERNAL.
 */
export const removeKeyed = internalMutation({
  args: { workspaceId: v.id("workspaces"), path: v.string(), key: v.string(), at: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, path: asked, key, at }) => {
    const path = await keyedPathOf(ctx.db, workspaceId, asked);
    const row = await nodeAt(ctx.db, workspaceId, path);
    if (row === null || row.goneAt !== undefined || row.storageKey !== key) return false;
    await applyObservation(convexNodeTable(ctx, workspaceId), {
      at: clampAt(at),
      rows: [],
      gone: [path],
    });
    return (await nodeAt(ctx.db, workspaceId, path))?.goneAt !== undefined;
  },
});

/** The most rows `productNoteKeys` reads: a new account has a handful, and a full answer is never needed to say no. */
const PRODUCT_NOTE_ROWS = 200;

/**
 * The keys of the notes Context writes into a workspace on its own, before anybody files anything: the root
 * `activity.md` log and Tex's notes under `tex/`. The starting layout does not count these as somebody's context
 * (`lib/scaffold/detect.ts` `hasExistingContext`), so a new account's folders are laid out although Tex and the
 * activity log got there first. Only keys a live row holds; capped, and a cap reached adds nothing more, which only
 * ever makes the bucket look fuller. INTERNAL.
 */
export const productNoteKeys = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(v.string()),
  handler: async (ctx, { workspaceId }) => {
    const activity = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", "activity.md"))
      .take(2);
    const tex = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).gte("path", "tex/").lt("path", "tex0"))
      .take(PRODUCT_NOTE_ROWS);
    const live = [...activity, ...tex].filter((row) => row.goneAt === undefined);
    return [
      ...live.filter((row) => typeof row.storageKey === "string").map((row) => row.storageKey as string),
      // The log's own name too, for a copy of it kept under its path.
      ...(activity.some((row) => row.goneAt === undefined) ? ["activity.md"] : []),
    ];
  },
});

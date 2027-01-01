/**
 * A keyed note's row as Convex's own functions wrote it until 2027-01-01, loaded in the tests as `functions/testKeyed`
 * (`test.setup.ts`): the worlds whose notes are Convex's rows are made with them. In production every note's row is its
 * workspace object's.
 */

import { v } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import { internalQuery, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { internalMutation } from "../../functions/lib/rowWatch/mutations";
import { isPlumbing } from "../../functions/lib/privacy";
import { convexNodeTable } from "../../functions/lib/nodes/convexTable";
import { applyObservation } from "../../functions/lib/nodes/observe";
import { idKeyFor, isNoteId } from "../../functions/lib/nodes/noteIds";
import type { Observation } from "../../functions/lib/nodes/table";
import { clampAt, entryOf, noteEntryValidator, type NoteEntry } from "./keyedEntry.helpers";
import { chatHomesOf } from "../../functions/lib/noteIds/texHome";
import { texKeyFor } from "../../../mcp/src/store/texRouting.js";
import { canonicalJobPath } from "../../functions/lib/nodes/folderJobs";
import type { DatabaseReader } from "../../_generated/server";
import { located, nodeAt } from "../../functions/lib/nodes/paths";

/**
 * The row a keyed path is looked up at: a built-in folder's default name reaches the folder doing that job
 * now (`folderJobs.ts`).
 */
export async function keyedPathOf(
  db: DatabaseReader,
  workspaceId: Id<"workspaces">,
  path: string,
): Promise<string> {
  return await canonicalJobPath(db, workspaceId, path);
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
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()) },
  returns: v.object({
    keyed: v.boolean(),
    notes: v.array(noteEntryValidator),
    /** Paths with no live note whose new note would be kept in Tex's Durable Object (`texHome.ts`), with its owner. */
    texHomes: v.array(v.object({ path: v.string(), owner: v.string() })),
  }),
  handler: async (ctx, { workspaceId, paths }) => {
    return await notesForPaths(ctx, workspaceId, paths);
  },
});

/** `notesFor`'s answer. */
export async function notesForPaths(ctx: QueryCtx, workspaceId: Id<"workspaces">, paths: string[]) {
  const notes: NoteEntry[] = [];
  const empty: Array<{ asked: string; path: string }> = [];
  for (const asked of [...new Set(paths)]) {
    // A built-in folder's default name reaches the folder doing that job now (`folderJobs.ts`),
    // answered under the path asked, which is the one the caller looks it up by.
    const path = await keyedPathOf(ctx.db, workspaceId, asked);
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

  await applyObservation(convexNodeTable(ctx, workspaceId), seamWrite(path, clampAt(at), { etag, size, noteId, storageKey: key }));
  const row = await nodeAt(ctx.db, workspaceId, path);
  if (row !== null && row.goneAt === undefined && row.storageKey !== undefined && row.noteId === noteId) {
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

type RecordKeyedArgs = {
  workspaceId: Id<"workspaces">;
  path: string;
  key: string;
  etag: string;
  size?: number;
  at: number;
};

async function recordKeyedRow(
  ctx: MutationCtx,
  { workspaceId, path: asked, key, etag, size, at }: RecordKeyedArgs,
): Promise<boolean> {
  const path = await keyedPathOf(ctx.db, workspaceId, asked);
  const row = await nodeAt(ctx.db, workspaceId, path);
  if (row === null || row.goneAt !== undefined || row.storageKey !== key || row.noteId === undefined) return false;
  await applyObservation(convexNodeTable(ctx, workspaceId), seamWrite(path, clampAt(at), { etag, size, noteId: row.noteId, storageKey: key }));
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

/** The Tex folder's path in this workspace, or `null`: the folder with the `tex` job, else a root `tex` folder with none. */
async function texFolderPath(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<string | null> {
  const doing = await db
    .query("nodes")
    .withIndex("by_workspace_role", (q) => q.eq("workspaceId", workspaceId).eq("role", "tex"))
    .take(4);
  const live = doing.find((row) => row.goneAt === undefined && row.kind === "folder");
  if (live !== undefined) return live.path;
  const root = await nodeAt(db, workspaceId, "tex");
  if (root !== null && root.goneAt === undefined && root.kind === "folder" && root.parentId === undefined && root.role === undefined) return "tex";
  return null;
}

/** The Tex object a new note at each of `paths` would be kept in: a personal workspace's Tex folder's, or a chat's home's. */
async function texHomesFor(ctx: QueryCtx, workspaceId: Id<"workspaces">, paths: string[]): Promise<Map<string, string>> {
  const workspace = paths.length === 0 ? null : await ctx.db.get(workspaceId);
  if (workspace?.kind !== "personal") return new Map([...(await chatHomesOf(ctx, workspaceId, paths))].map(([path, chat]) => [path, `chat:${chat}`]));
  const folder = await texFolderPath(ctx.db, workspaceId);
  return new Map(folder === null ? [] : paths.filter((path) => path.startsWith(`${folder}/`)).map((path) => [path, `person:${workspaceId}`]));
}

/** Whether `key` is the Tex key a new note `noteId` at `path` may be adopted under. */
async function isTexKeyFor(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  path: string,
  noteId: string,
  key: string,
): Promise<boolean> {
  const owner = (await texHomesFor(ctx, workspaceId, [path])).get(path);
  return owner !== undefined && key === texKeyFor(owner, idKeyFor(noteId, path));
}

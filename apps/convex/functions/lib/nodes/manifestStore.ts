/**
 * The whole-tree walk (`syncManifest`), answered from the workspace object's rows, a page at a time.
 *
 * Nothing about privacy is decided here: the store answers `list` from the rows and `privacy.md` from the tree's
 * rules, and the unchanged `syncManifest` decides what the caller sees with `canSee`.
 */

import type { Audience } from "./rowAccess";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { FileStore } from "../fileOps/store";
import { objectServedStore } from "./objectTreeStore";
import { mirrorFile } from "./privacyMirror";
import { NODE_PRIVACY_KEY, type NodeRow, type PrivacyMirror } from "./table";

/**
 * The store under the rows: no bucket at all. `servedNodesStore` answers
 * `list` from the rows and `privacy.md` from the mirror itself, so anything
 * that reaches this is a read a tree answer should never have made, and it
 * fails rather than open the bucket.
 */
export const NO_BUCKET: FileStore = {
  list: async () => {
    throw new Error("a tree read reads no bucket");
  },
  get: async () => {
    throw new Error("a tree read reads no bucket");
  },
} as unknown as FileStore;

/** One page of live file rows in key order, from just after `after`. */
export type NodePage = (
  after: string | undefined,
  limit: number,
  /** The folder the rows must lie beneath, when the caller wants only that subtree. A page may ignore it. */
  root?: string,
) => Promise<{ rows: NodeRow[]; cursor: string | null }>;

/** The folder every key under `prefix` lies beneath: `a/b/` and `a/b/c` are both under `a/b`. */
export function rootOfPrefix(prefix: string): string {
  const slash = prefix.lastIndexOf("/");
  return slash === -1 ? "" : prefix.slice(0, slash);
}

/**
 * A store whose listings page the tree's rows and whose `privacy.md` is the
 * tree's rules. Every other read is the bucket's own, through the prototype,
 * as the retired D1 table's `treeListingStore` does it.
 *
 * The cursor it hands back is the last key of the page, a path the caller was
 * given, never anything about rows it was not.
 */
export function nodesPagedStore(
  base: FileStore,
  page: NodePage,
  mirror: PrivacyMirror | null,
  level?: NodePage,
): FileStore {
  const store = Object.create(base) as FileStore;
  // Non-enumerable, as the meaning index is attached: readers that list
  // differently from the tree ask these, and nothing walking the store carries them out.
  Object.defineProperty(store, SERVED, { value: true, enumerable: false });
  if (level) {
    store.listLevel = async (options) => {
      const prefix = options?.prefix ?? "";
      const after = options?.cursor ?? options?.startAfter;
      const limit = Math.min(1000, options?.limit ?? 1000);
      const result = await level(after, limit, prefix);
      const listing = oneLevel(result.rows, prefix, undefined);
      if (result.cursor === null) return listing;
      const slash = result.cursor.indexOf("/", prefix.length);
      const cursor = slash < 0 ? result.cursor : result.cursor.slice(0, slash + 1);
      return { ...listing, truncated: true, cursor };
    };
  }
  let whole: Promise<NodeRow[]> | null = null;
  store.list = async (options) => {
    const prefix = options?.prefix ?? "";
    if (options?.delimiter === "/") {
      if (store.listLevel && !options.walkFolders && (prefix === "" || prefix.endsWith("/"))) {
        return store.listLevel(options);
      }
      const root = rootOfPrefix(prefix);
      if (root && !options.walkFolders && !whole) {
        return oneLevel(await everyRow(page, root), prefix, options.cursor ?? options.startAfter);
      }
      // One level, the whole of it in one answer, from one read of the tree
      // kept for the life of this store: a picker that lists folder after
      // folder reads the rows once, not once per folder.
      whole ??= everyRow(page);
      return oneLevel(await whole, prefix, options.cursor ?? options.startAfter);
    }
    const cursor = options?.cursor;
    let after = typeof cursor === "string" && cursor !== "" ? cursor : options?.startAfter;
    // Start at the prefix itself rather than at the top of the tree.
    if (prefix !== "" && (after === undefined || after < prefix)) after = prefix;
    const limit = options?.limit !== undefined && options.limit > 0 ? options.limit : 1000;
    const root = rootOfPrefix(prefix);
    const { rows, cursor: next } = await page(after, limit, root === "" ? undefined : root);
    const inside = rows.filter((row) => row.path.startsWith(prefix));
    // A row past the prefix means the rest of the tree is past it too.
    const done = next === null || inside.length < rows.length;
    return {
      objects: inside.map((row) => ({
        key: row.path,
        ...(row.etag !== undefined ? { etag: row.etag } : {}),
        ...(row.size !== undefined ? { size: row.size } : {}),
        ...(row.uploaded !== undefined ? { uploaded: new Date(row.uploaded) } : {}),
        ...(row.noteId !== undefined ? { noteId: row.noteId } : {}),
      })),
      truncated: !done,
      ...(done || rows.length === 0 ? {} : { cursor: rows[rows.length - 1]!.path }),
    };
  };
  store.get = async (key, ...rest) => {
    if (key !== NODE_PRIVACY_KEY) return await base.get(key, ...rest);
    return mirrorFile(mirror) as Awaited<ReturnType<FileStore["get"]>>;
  };
  return store;
}

/** Marks a store whose listings are the tree's (`isServedStore`). */
const SERVED = Symbol("nodesServed");

/** Whether `store` lists the Convex tree's rows rather than the bucket. */
export function isServedStore(store: FileStore): boolean {
  return (store as unknown as Record<symbol, unknown>)[SERVED] === true;
}

/** Every key a served store lists, in key order: one read of the rows. */
export async function servedKeys(store: FileStore): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await store.list({ limit: FOLD_PAGE, ...(cursor === undefined ? {} : { cursor }) });
    for (const object of page.objects ?? []) keys.push(object.key);
    if (!page.truncated || page.cursor === undefined || page.cursor === cursor) return keys;
    if (keys.length >= WHOLE_TREE_ROWS) throw new Error("the tree did not finish within its row bound");
    cursor = page.cursor;
  }
}

/** Rows one whole-tree read takes before it stops: past the largest workspace. */
const WHOLE_TREE_ROWS = 250_000;

async function everyRow(page: NodePage, root?: string): Promise<NodeRow[]> {
  const rows: NodeRow[] = [];
  let after: string | undefined;
  while (rows.length < WHOLE_TREE_ROWS) {
    const next = await page(after, FOLD_PAGE, root);
    rows.push(...next.rows);
    if (next.cursor === null || next.cursor === after || next.rows.length === 0) return rows;
    after = next.cursor;
  }
  // A walk that does not end is not a tree to draw from.
  throw new Error("the tree did not finish within its row bound");
}

/** A delimited listing of one folder from every row, as the S3 adapter answers it. */
function oneLevel(rows: readonly NodeRow[], prefix: string, after: string | undefined) {
  const objects: { key: string; etag?: string; size?: number; uploaded?: Date; noteId?: string }[] = [];
  const folders = new Set<string>();
  for (const row of rows) {
    if (!row.path.startsWith(prefix)) continue;
    if (after !== undefined && after !== "" && row.path <= after) continue;
    const rest = row.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      objects.push({
        key: row.path,
        ...(row.etag !== undefined ? { etag: row.etag } : {}),
        ...(row.size !== undefined ? { size: row.size } : {}),
        ...(row.uploaded !== undefined ? { uploaded: new Date(row.uploaded) } : {}),
        ...(row.noteId !== undefined ? { noteId: row.noteId } : {}),
      });
    } else {
      folders.add(`${prefix}${rest.slice(0, slash + 1)}`);
    }
  }
  return { objects, delimitedPrefixes: [...folders], truncated: false };
}

/**
 * The store a walk of this workspace reads: its workspace object's, or `null` where the object cannot answer now
 * (`objectTreeStore.ts`), and then the walk is refused. Convex holds no copy to read instead.
 */
export async function servedNodesStore(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  base: FileStore,
  audience: Audience = "member",
  caller?: string,
  writing = false,
): Promise<FileStore | null> {
  return await objectServedStore(ctx, workspaceId, base, audience, { writing, ...(caller === undefined ? {} : { caller }) });
}

/** Rows one read of the whole tree takes per page. */
const FOLD_PAGE = 2_000;

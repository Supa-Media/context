/**
 * Test-only tree seeding: the rows a finished first copy leaves in the Convex
 * tree, laid down directly from a test's bucket. Production rows come from the
 * product's own writes through the seam (`lib/noteIds/*`), never from a listing,
 * so these helpers are the only place a test writes `nodes` rows by hand.
 * Re-exported from `fixtures.helpers.ts`.
 */

import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { convexNodeTable } from "../functions/lib/nodes/convexTable";
import { latestS3Of } from "./storeStub.helpers";
import { idKeyFor } from "../functions/lib/nodes/noteIds";
import type { TestConvex } from "./fixtures.helpers";

/** The workspaces `keyRows` keyed, by the test deployment they are in. */
const keyedHere = new WeakMap<TestConvex, Set<Id<"workspaces">>>();

/** Whether every note of this workspace is at its id key: `keyRows` put them there, or it was empty at its first binding. */
export async function isKeyed(t: TestConvex, workspaceId: Id<"workspaces">): Promise<boolean> {
  if (keyedHere.get(t)?.has(workspaceId)) return true;
  return await t.run(async (ctx) =>
    (await ctx.db.query("nodeTrees").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())?.paths === "built",
  );
}

/** Copy each live note's bytes in the workspace's test bucket to its id key, and point its row there. */
export async function keyRows(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  const backend = await backendOf(t, workspaceId);
  await t.run(async (ctx) => {
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect();
    for (const row of rows) {
      if (row.kind !== "file" || row.goneAt !== undefined || row.storageKey !== undefined) continue;
      const bytes = backend?.objects.get(row.path);
      // Left without a key, the note would be unreadable and a test could pass for the wrong reason.
      if (backend === null || bytes === undefined || row.etag === undefined || row.noteId === undefined) throw new Error(`cannot key ${row.path}: no id, version or bytes`);
      const storageKey = idKeyFor(row.noteId, row.path);
      const etag = `${bytes.etag}-key`;
      backend.objects.set(storageKey, { ...bytes, etag });
      await ctx.db.patch(row._id, { storageKey, etag, keyedFrom: { pathEtag: row.etag, keyEtag: etag } });
    }
  });
  const keyed = keyedHere.get(t) ?? new Set();
  keyedHere.set(t, keyed.add(workspaceId));
}

/** The in-memory bucket the workspace's binding names, or `null`. */
async function backendOf(t: TestConvex, workspaceId: Id<"workspaces">) {
  const binding = await t.run((ctx) =>
    ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .first(),
  );
  return binding?.bucket === undefined ? null : latestS3Of(binding.bucket);
}

/**
 * Lay the path objects of the workspace's bucket (as the test seeded them) into
 * `nodes`, and mark the tree served. Test-only: production rows come from the
 * product's own writes, never from a listing.
 */
export async function seedTreeFromBucket(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  // Once keyed, the bucket's path objects are frozen copies: laying them again would bring back every note moved
  // or trashed since, so a keyed workspace's rows change only through the product.
  if (await isKeyed(t, workspaceId)) return;
  const backend = await backendOf(t, workspaceId);
  if (backend === null) await seedTreeRows(t, workspaceId, []);
  else await seedTreeFromStore(t, workspaceId, backend);
}

/**
 * `seedTreeRows` for a test bucket. Access comes from the rows and the rules a
 * test seeds (`translateBucketRules`), never from a `privacy.md` in the bucket.
 */
export async function seedTreeFromStore(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  store: { objects: Map<string, { etag: string; bytes: Uint8Array }> },
): Promise<void> {
  await seedTreeRows(t, workspaceId, pathObjectsOf(store));
}

/** A note's or file's id key (`notes/<id>.md`, `files/<id>.<ext>`): the bytes a row names, never a name of its own. */
const ID_KEY = /^(notes|files)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[^/]*)?$/;

/**
 * A test bucket's path objects as `seedTreeRows` takes them: top-level dot folders, folder markers and the id keys a
 * keyed workspace's rows already name are not rows.
 */
export function pathObjectsOf(store: { objects: Map<string, { etag: string; bytes: Uint8Array }> }): { path: string; etag: string; size: number }[] {
  return [...store.objects.entries()]
    .filter(([key]) => !key.startsWith(".") && !key.endsWith("/") && !ID_KEY.test(key))
    .map(([path, value]) => ({ path, etag: value.etag, size: value.bytes.byteLength }));
}

/**
 * Write `nodes` rows for path objects, with their folders, and the served
 * `nodeTrees` row a finished copy leaves. Test-only: the product writes these
 * rows through its seam (`lib/noteIds/*`), never by listing the bucket.
 */
export async function seedTreeRows(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  objects: readonly (string | { path: string; etag?: string; size?: number; uploaded?: number; noteId?: string })[],
): Promise<void> {
  const rows = objects.map((object) => (typeof object === "string" ? { path: object, etag: object } : object));
  await t.run(async (ctx) => {
    // The seam's own table writes the rows: a folder takes its job and a file its id as the product's writes do.
    const table = convexNodeTable(ctx as MutationCtx, workspaceId);
    const now = Date.now();
    const folders = new Map<string, string>();
    const folderFor = async (path: string): Promise<string | undefined> => {
      if (path === "") return undefined;
      const known = folders.get(path) ?? (await table.byPath(path))?.id;
      if (known !== undefined) {
        folders.set(path, known);
        return known;
      }
      const slash = path.lastIndexOf("/");
      const parentId = await folderFor(slash < 0 ? "" : path.slice(0, slash));
      const id = await table.insert({
        path,
        parentId,
        name: slash < 0 ? path : path.slice(slash + 1),
        kind: "folder",
        observedAt: now,
      });
      folders.set(path, id);
      return id;
    };
    let files = 0;
    for (const object of rows) {
      // A folder marker (`1-projects/`) is a folder row, never a file.
      if (object.path.endsWith("/")) {
        await folderFor(object.path.slice(0, -1));
        continue;
      }
      // Laid once: a second call (a test that seeded more notes) adds only the paths the tree does not hold yet.
      if ((await table.byPath(object.path)) !== null) {
        files += 1;
        continue;
      }
      const slash = object.path.lastIndexOf("/");
      const parentId = await folderFor(slash < 0 ? "" : object.path.slice(0, slash));
      await table.insert({
        path: object.path,
        parentId,
        name: slash < 0 ? object.path : object.path.slice(slash + 1),
        kind: "file",
        etag: object.etag,
        size: object.size,
        uploaded: object.uploaded,
        ...(object.noteId === undefined ? {} : { noteId: object.noteId }),
        observedAt: now,
      });
      // The change log hears of a new file as the seam's own write does (`convexTable.ts` `logChange`).
      await table.logChange?.(object.path, false);
      files += 1;
    }
    const tree = await ctx.db
      .query("nodeTrees")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    const served = { status: "ready" as const, dirty: false, files, sweptAt: now };
    if (tree === null) await ctx.db.insert("nodeTrees", { workspaceId, ...served });
    else await ctx.db.patch(tree._id, served);
  });
}

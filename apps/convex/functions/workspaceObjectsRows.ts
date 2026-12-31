/**
 * The tree's side of copying each workspace into its workspace object, and
 * the one record of where its notes are read from (decided by the owner,
 * 2026-11-01; `docs/decisions/storage-and-credentials/workspace-objects.md`).
 * The actions that open a bucket and the object are `workspaceObjects.ts`;
 * these read and write only the tree and the record, never a credential, so
 * they stay out of the analyzer's decrypting list.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { markTreeCopyStale } from "./lib/nodes/treeCopyStop";
import { objectAccessSet } from "./lib/nodes/accessSet";
import { nodePaths } from "./lib/nodes/paths";
import { readsKey } from "./lib/cleanup/rows";
import { objectIdOf } from "./lib/workspaceObjects/rows";

const homeValidator = v.union(v.literal("bucket"), v.literal("dual"), v.literal("object"));
export type NotesHome = "bucket" | "dual" | "object";

/** Rows walked per page: one page's rows stay well inside a query's read limits. */
const ROWS_PER_PAGE = 500;
/** Workspaces per page of a run. */
const WORKSPACES_PER_PAGE = 25;

const rowValidator = v.object({
  _id: v.string(),
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  noteId: v.optional(v.string()),
  storageKey: v.optional(v.string()),
  etag: v.optional(v.string()),
  size: v.optional(v.number()),
  collaborates: v.optional(v.boolean()),
  uploaded: v.optional(v.number()),
  role: v.optional(v.string()),
  order: v.optional(v.number()),
  archiveOf: v.optional(v.string()),
  sort: v.optional(v.string()),
  _creationTime: v.optional(v.number()),
});

async function recordOf(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceObjectHomes"> | null> {
  return await db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** Where `workspaceId`'s notes are read from: no record is `bucket`. */
export const homeOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: homeValidator,
  handler: async (ctx, { workspaceId }) => (await recordOf(ctx.db, workspaceId))?.home ?? "bucket",
});

/**
 * Where `workspaceId`'s notes are read from and when they were last copied whole, as the gateway's binding carries
 * them (`notesHome`, `notesBackfilledAt`), so a store the console builds reads exactly what the gateway's does.
 */
export const notesOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ home: homeValidator, backfilledAt: v.union(v.number(), v.null()) }),
  handler: async (ctx, { workspaceId }) => {
    const record = await recordOf(ctx.db, workspaceId);
    return { home: record?.home ?? "bucket", backfilledAt: record?.backfilledAt ?? null };
  },
});

/**
 * A workspace a check could not open, in closed words and counts only (the answer is public): its kind, or `gone`
 * once deleted; whether it has a storage row and of which provider; and how many tree rows it still has.
 */
/** Whether a live tree row reads this storage key: the repair's test for a note text the object lacks. */
export const rowReadsKey = internalQuery({
  args: { workspaceId: v.id("workspaces"), key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId, key }) => await readsKey(ctx.db, workspaceId, key),
});

/**
 * The storage keys of live notes written after `since` (the `observedAt` index), up to `limit`: what a repair of
 * only the recent writes walks instead of the whole bucket. `complete` is false when more were written since.
 */
export const keysWrittenSince = internalQuery({
  args: { workspaceId: v.id("workspaces"), since: v.number(), limit: v.number() },
  returns: v.object({ keys: v.array(v.string()), complete: v.boolean() }),
  handler: async (ctx, { workspaceId, since, limit }) => {
    const observed = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_observed", (q) => q.eq("workspaceId", workspaceId).gt("observedAt", since))
      .take(limit + 1);
    const keys = new Set<string>();
    for (const row of observed.slice(0, limit)) {
      if (row.kind === "file" && row.goneAt === undefined && typeof row.storageKey === "string") keys.add(row.storageKey);
    }
    return { keys: [...keys].sort(), complete: observed.length <= limit };
  },
});

export const describeUnopened = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.string(),
  handler: async (ctx, { workspaceId }) => {
    const workspace = await ctx.db.get(workspaceId);
    const kind = workspace === null ? "gone" : workspace.kind === "personal" ? "personal" : "shared";
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .first();
    const provider = binding === null ? "none" : /^[a-z0-9_-]{1,20}$/.test(String(binding.provider)) ? String(binding.provider) : "other";
    const rows = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))
      .take(1001);
    return `${kind}/binding=${provider}/rows=${rows.length > 1000 ? ">1000" : rows.length}`;
  },
});

/** The whole record, for a run to decide what is left to do. */
export const recordFor = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => await recordOf(ctx.db, workspaceId),
});

/**
 * The live rows of one workspace, at the paths its readers use now
 * (`nodePaths`: built from parents where the workspace is flipped, so a moved
 * folder's notes are at their new paths), after the path `after`.
 */
export const rowsPage = internalQuery({
  args: { workspaceId: v.id("workspaces"), after: v.optional(v.string()), inventory: v.optional(v.literal(true)) },
  returns: v.object({ rows: v.array(rowValidator), next: v.union(v.string(), v.null()), access: v.optional(v.any()) }),
  handler: async (ctx, { workspaceId, after, inventory }) => {
    if (inventory && (after !== undefined || (await recordOf(ctx.db, workspaceId))?.home !== "object")) return { rows: [], next: null };
    const paths = await nodePaths(ctx.db, workspaceId);
    const rows: Array<typeof rowValidator.type> = [];
    let scanned = 0;
    for await (const row of paths.rows("", after)) {
      scanned += 1;
      if (inventory && scanned > ROWS_PER_PAGE) return { rows: [], next: row.path };
      if (row.goneAt === undefined && row.workspaceId === workspaceId) {
        const extra = row as Doc<"nodes"> & { collaborates?: boolean };
        rows.push({
          _id: objectIdOf(row),
          path: row.path,
          kind: row.kind,
          ...(row.noteId === undefined ? {} : { noteId: row.noteId }),
          ...(row.storageKey === undefined ? {} : { storageKey: row.storageKey }),
          ...(row.etag === undefined ? {} : { etag: row.etag }),
          ...(row.size === undefined ? {} : { size: row.size }),
          ...(extra.collaborates === undefined ? {} : { collaborates: extra.collaborates }),
          ...(row.uploaded === undefined ? {} : { uploaded: row.uploaded }),
          ...(row.role === undefined ? {} : { role: row.role }),
          ...(row.order === undefined ? {} : { order: row.order }),
          ...(row.archiveOf === undefined ? {} : { archiveOf: row.archiveOf }),
          ...(row.sort === undefined ? {} : { sort: row.sort }),
          _creationTime: row._creationTime,
        });
      }
      if (!inventory && scanned >= ROWS_PER_PAGE) return { rows, next: row.path };
    }
    // The inventory must see rows and access in the same read transaction. Never assemble a partial copy.
    if (inventory) {
      const access = await objectAccessSet(ctx, workspaceId, { requireComplete: true });
      if (access.rows.length > ROWS_PER_PAGE) return { rows: [], next: null };
      return { rows, next: null, access };
    }
    return { rows, next: null };
  },
});

/** One page of the workspaces that have storage, in id order. */
export const workspacesPage = internalQuery({
  args: { inventory: v.optional(v.literal(true)), cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ ids: v.array(v.id("workspaces")), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, { cursor, inventory }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: inventory ? 8 : WORKSPACES_PER_PAGE });
    // Count unbound workspaces too. Inventory never changes homes or reads note bodies.
    if (inventory) return { ids: page.page.map(row => row._id), cursor: page.continueCursor, done: page.isDone };
    const ids: Id<"workspaces">[] = [];
    for (const workspace of page.page) {
      const binding = await ctx.db
        .query("storageBindings")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
        .first();
      if (binding !== null) ids.push(workspace._id);
    }
    return { ids, cursor: page.continueCursor, done: page.isDone };
  },
});

/** The workspace a handle names, for a run on it alone; `null` for none. */
export const workspaceBySlug = internalQuery({
  args: { slug: v.string() },
  returns: v.union(v.id("workspaces"), v.null()),
  handler: async (ctx, { slug }) => {
    const workspace = await ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    return workspace?._id ?? null;
  },
});

/** Every workspace at `home`. */
export const atHome = internalQuery({
  args: { home: homeValidator },
  returns: v.array(v.id("workspaces")),
  handler: async (ctx, { home }) => {
    const records = await ctx.db
      .query("workspaceObjectHomes")
      .withIndex("by_home", (q) => q.eq("home", home))
      .collect();
    // A deleted workspace's record is left behind with nothing to check or switch: it is not listed.
    const live = await Promise.all(records.map(async (record) => ((await ctx.db.get(record.workspaceId)) === null ? null : record.workspaceId)));
    return live.filter((id): id is Id<"workspaces"> => id !== null);
  },
});

/** Reserve the current home, record a switch accepted by the object, or mark a stopped copy. */
export const recordHome = internalMutation({
  args: { workspaceId: v.id("workspaces"), home: homeValidator, now: v.number(), markPriorStop: v.optional(v.boolean()), reserve: v.optional(v.boolean()) },
  returns: v.union(v.null(), v.literal("LOCAL_HOSTING"), v.literal("HOME_CHANGED")),
  handler: async (ctx, { workspaceId, home, now, markPriorStop, reserve }) => {
    const record = await recordOf(ctx.db, workspaceId);
    const workspace = await ctx.db.get(workspaceId);
    if (workspace?.localServerHash !== undefined && workspace.localCloudAt === undefined) return "LOCAL_HOSTING" as const;
    if (reserve) {
      // A first switch and chooseLocalHosting contend on this same row. Keep the
      // old read home even on a lost reply so retrying the switch stays safe.
      if (!workspace || (record?.home ?? "bucket") !== home) return "HOME_CHANGED" as const;
      if (!record) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home, since: now });
      return null;
    }
    // Record a prior stop or one confirmed before an object-only arrangement. Never change homes or clear a mark.
    if (markPriorStop) {
      if (home !== "object" || record?.home !== "object" || workspace === null) throw new Error("NOT_OBJECT_HOME");
      await markTreeCopyStale(ctx, workspaceId);
      return null;
    }
    if (record?.home === "object" && home !== "object") throw new Error("TREE_RECOVERY_REQUIRED");
    if (record === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home, since: now });
    else if (record.home !== home) await ctx.db.patch(record._id, { home, since: now });
    return null;
  },
});

/** What a copy or a sync left: when, and the digest and rules version the object now holds. */
export const recordCopy = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    backfilledAt: v.optional(v.number()),
    rowsSha: v.optional(v.string()),
    rulesVersion: v.optional(v.number()),
    rowsSyncedAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, ...fields }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record === null) return null;
    const patch = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    await ctx.db.patch(record._id, patch);
    return null;
  },
});

const bodiesValidator = v.object({
  bucketKeys: v.number(),
  objectKeys: v.number(),
  missingInObject: v.number(),
  extraInObject: v.number(),
  differ: v.number(),
});

export const parityValidator = v.object({
  at: v.number(),
  bodies: bodiesValidator,
  rows: v.object({ convex: v.number(), object: v.number(), match: v.boolean() }),
  rules: v.object({ match: v.boolean() }),
  visibility: v.object({ principals: v.number(), checked: v.number(), differ: v.number() }),
});

/** The last parity check's counts. */
export const recordParity = internalMutation({
  args: { workspaceId: v.id("workspaces"), parity: parityValidator },
  returns: v.null(),
  handler: async (ctx, { workspaceId, parity }) => {
    const record = await recordOf(ctx.db, workspaceId);
    if (record !== null) await ctx.db.patch(record._id, { parity });
    return null;
  },
});

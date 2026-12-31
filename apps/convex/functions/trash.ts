/**
 * Emptying the trash (decided by the owner, 2026-10-17: "30 days, Trash page first";
 * `docs/decisions/storage-and-credentials/notes-by-id.md`, "Emptying the
 * trash"). The Trash page's list and what is due are the workspace object's
 * (`apps/mcp/src/workspaceStore/trashList.js`).
 *
 * Erasing is never silent: every trashed note shows its date before it comes,
 * on the Trash page and on the note itself (`trashedNotes.ts`). It runs once a
 * day (`crons.ts`). The object removes the rows first (so nothing can restore a
 * note whose bytes are going), and `trashErasures` records what the bucket must
 * still remove, which the bucket half (`trashEmptying.ts`) works off and clears.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalQuery, query } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { TRASH_KEEP_DAYS } from "./lib/trash/bin";
import { copyStale } from "./lib/nodes/treeCopyStop";

/** Workspaces one page of the daily pass looks at. */
const WORKSPACE_PAGE = 20;

const itemValidator = v.object({
  /** The trash key Restore takes back from. */
  trash: v.string(),
  /** Where it was, and where Restore puts it. */
  path: v.string(),
  kind: v.union(v.literal("file"), v.literal("folder")),
  /** When it was moved to the trash. */
  at: v.number(),
  /** When it is erased for good. */
  eraseAt: v.number(),
  byYou: v.boolean(),
  /** "@ana", or `null` when the mover has no personal workspace or the trail does not say. */
  byName: v.union(v.string(), v.null()),
  /** Notes inside a trashed folder this caller may see; 1 for a note. */
  notes: v.number(),
});

/**
 * Kept for installed apps from before Dec 31 2026, which ask it when the gateway cannot list their trash. The list is
 * the workspace object's (`POST /files/trash-list`); there is none here, so this names nothing.
 */
export const listTrash = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ items: v.array(itemValidator), more: v.boolean(), keepDays: v.number() }),
  handler: async () => ({ items: [], more: false, keepDays: TRASH_KEEP_DAYS }),
});

/* -------------------------------------------------------------------------- */
/*                                   erasing                                  */
/* -------------------------------------------------------------------------- */

/**
 * The daily pass (`crons.ts`): one page of keyed workspaces, each handed to the
 * erase, and the next page scheduled.
 */
export const emptyDue = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const layout = await ctx.db.query("noteIdLayout").first();
    if (layout?.mode !== "keys") return null;
    const page = await ctx.db.query("noteIdCopies").paginate({ cursor: cursor ?? null, numItems: WORKSPACE_PAGE });
    for (const copies of page.page) {
      if (copies.keyedAt === undefined) continue;
      // The erase asks the workspace's object what is due (`ws.trash.due`, `lib/trash/objectErase.ts`).
      if (!(await copyStale(ctx, copies.workspaceId))) continue;
      await ctx.scheduler.runAfter(0, internal.functions.trashEmptying.eraseWorkspace, { workspaceId: copies.workspaceId });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.functions.trash.emptyDue, { cursor: page.continueCursor });
    return null;
  },
});

/** The erasures this workspace's bucket has still to finish, oldest first. */
export const pendingErasures = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(v.object({ id: v.id("trashErasures"), keys: v.array(v.string()), histories: v.array(v.string()) })),
  handler: async (ctx, { workspaceId }) =>
    // A record still waiting on its object's erase (`trashObject.ts`) is not the bucket half's yet.
    // Select ready work before the limit so a delayed mirror cannot starve later confirmed erasures.
    (await ctx.db.query("trashErasures")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .filter((q) => q.neq(q.field("objectPending"), true))
      .take(50)).map((row) => ({
      id: row._id,
      keys: row.keys,
      histories: row.histories,
    })),
});

/** The bucket removed everything this erasure named. */
export const finishErasure = internalMutation({
  args: { id: v.id("trashErasures") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if ((await ctx.db.get(id)) !== null) await ctx.db.delete(id);
    return null;
  },
});

/** The bucket could not finish this erasure: kept, with a fixed label, for the next pass. */
export const failErasure = internalMutation({
  args: { id: v.id("trashErasures"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, error }) => {
    const row = await ctx.db.get(id);
    if (row !== null) await ctx.db.patch(id, { attempts: row.attempts + 1, error });
    return null;
  },
});

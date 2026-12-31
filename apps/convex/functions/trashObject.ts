/**
 * Emptying the trash of a workspace whose notes live in its object (`lib/trash/objectErase.ts`), and the owner's
 * delete of its old copies (`oldCopiesObject.ts`): the control plane names the folder, the object removes its rows
 * (`ws.write.erase`), and this records what the bucket half still deletes
 * (`docs/decisions/storage-and-credentials/background-tree-writers.md`). INTERNAL.
 *
 * The record is held back from the bucket half (`objectPending`) until the object answered the folder's last page
 * (`append` with `done`), and holds only the keys the object's own pages named. So a run that dies before the object
 * erased anything deletes nothing a restore could still want, and one that dies between the object's answer and its own
 * record leaves those bytes in the bucket: a leak, never a loss.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { recordAudit } from "./lib/audit";
import { TRASH_KEEP_DAYS } from "./lib/trash/bin";

async function pendingFor(db: DatabaseReader, workspaceId: Id<"workspaces">, folder: string) {
  const rows = await db.query("trashErasures").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect();
  return rows.find((row) => row.objectPending === true && !row.mirrorOnly && row.folder === folder) ?? null;
}

/** The record for erasing `folder` in the object, made once. */
export const begin = internalMutation({
  args: { workspaceId: v.id("workspaces"), folder: v.string() },
  returns: v.id("trashErasures"),
  handler: async (ctx, { workspaceId, folder }) => {
    const held = await pendingFor(ctx.db, workspaceId, folder);
    if (held !== null) return held._id;
    return await ctx.db.insert("trashErasures", {
      workspaceId,
      folder,
      path: folder,
      keys: [],
      // Set, so `append` can tell this record from an older one whose `keys` were guesses.
      mirrorKeys: [],
      histories: [],
      claimedAt: Date.now(),
      attempts: 0,
      objectPending: true,
    });
  },
});

/** One erased page's keys, added to the record. On the folder's last page (`done`) the record goes to the bucket half. */
export const append = internalMutation({
  args: { id: v.id("trashErasures"), keys: v.array(v.string()), done: v.boolean(), audit: v.boolean(), files: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, keys, done, audit, files }) => {
    const row = await ctx.db.get(id);
    if (row === null || !row.objectPending || row.mirrorOnly) return null;
    // An older pending record mixed keys guessed from Convex's rows with the object's own: only the object's are kept.
    const confirmed = [...new Set(row.mirrorKeys === undefined ? keys : [...row.keys, ...keys])];
    await ctx.db.patch(id, done ? { keys: confirmed, mirrorKeys: undefined, objectPending: undefined } : { keys: confirmed, mirrorKeys: [] });
    if (done && audit) {
      await recordAudit(ctx, {
        workspaceId: row.workspaceId,
        action: "file.delete",
        paths: [row.folder],
        details: { files, erasedFromTrash: true, keptDays: TRASH_KEEP_DAYS },
      });
    }
    return null;
  },
});

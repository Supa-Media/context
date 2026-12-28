/**
 * Emptying the trash of a workspace whose notes live in its object (`lib/trash/objectErase.ts`), and the owner's
 * delete of its old copies (`oldCopiesObject.ts`): the control plane names the folder, the object removes its rows
 * (`ws.write.erase`), and this records what the bucket half still deletes. The rows themselves reach Convex through the
 * mirror, never from here (`docs/decisions/storage-and-credentials/background-tree-writers.md`). INTERNAL.
 *
 * The record starts with crash-recovery candidates from the mirror, kept apart from the object's erased keys, and is
 * held back from the bucket half (`objectPending`) until the erase is known to have happened: the object answered the
 * folder's last page (`append` with `done`), or a later pass finds the folder gone from the mirror (`settle`). So a run
 * that dies between the object's answer and its own record still leaves the keys to delete, and a run that dies before
 * the object erased anything deletes nothing a restore could still want.
 *
 * Off Convex (SUPA-93): once `files.tree-copy-stopped` has stopped Convex's copy of a workspace on its object
 * (`copyStale`), that copy is the stale side. What is due is then the object's word (`ws.trash.due`), the record starts
 * with no keys from the copy (a note restored since would still be under the folder there, and its bytes would go),
 * and `settle` no longer reads the copy to decide an erase finished. The object's own pages name every key it erased.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { recordAudit } from "./lib/audit";
import { nodeAt, rowsAfter } from "./lib/nodes/paths";
import { GROUP_SCAN, stampFolders, TRASH_KEEP_DAYS } from "./lib/trash/bin";
import { copyStale } from "./lib/nodes/treeCopyStop";

/**
 * The oldest stamp folder past its date, as the mirror holds it, or `null` when none is due at `now`. Once Convex's
 * copy of the tree has stopped for the workspace (`copyStale`), it answers `{ stopped: true }` and names nothing: what
 * is due is then the object's to say (`ws.trash.due`).
 */
export const dueFolder = internalQuery({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  returns: v.union(v.string(), v.null(), v.object({ stopped: v.literal(true) })),
  handler: async (ctx, { workspaceId, now }) => {
    if (await copyStale(ctx, workspaceId)) return { stopped: true as const };
    return (await stampFolders(ctx.db, workspaceId)).find((stamp) => stamp.eraseAt <= now)?.folder ?? null;
  },
});

async function pendingFor(db: DatabaseReader, workspaceId: Id<"workspaces">, folder: string) {
  const rows = await db.query("trashErasures").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect();
  return rows.find((row) => row.objectPending === true && row.folder === folder) ?? null;
}

/** The record for erasing `folder` in the object, made once with the keys the mirror holds under it. */
export const begin = internalMutation({
  args: { workspaceId: v.id("workspaces"), folder: v.string() },
  returns: v.id("trashErasures"),
  handler: async (ctx, { workspaceId, folder }) => {
    const held = await pendingFor(ctx.db, workspaceId, folder);
    if (held !== null) return held._id;
    // Bounded: the object's answers add what a folder bigger than this holds. With the copy stopped, nothing is taken
    // from it: the keys it holds under the folder may name a note restored since, and only the object's pages say.
    const rows = (await copyStale(ctx, workspaceId)) ? [] : await rowsAfter(ctx.db, workspaceId, folder, undefined, GROUP_SCAN);
    const keys = [...new Set(rows.flatMap((row) => (row.kind === "file" && row.storageKey !== undefined ? [row.storageKey] : [])))];
    return await ctx.db.insert("trashErasures", {
      workspaceId,
      folder,
      path: folder,
      keys: [],
      mirrorKeys: keys,
      histories: [],
      claimedAt: Date.now(),
      attempts: 0,
      objectPending: true,
    });
  },
});

/**
 * Older pending records mixed the mirror's guesses with the object's receipts. Treat those keys as unconfirmed too.
 * A missed restore can leave a live note under its old trash path even after copying resumes. Its storage key still
 * has a row. Only recover a missing receipt after the mirror has actually dropped that key (a lost erase response).
 * The common case has no unmatched candidates and does no extra reads.
 */
async function completedKeys(db: DatabaseReader, row: Doc<"trashErasures">, confirmed: Set<string>, candidates: string[]) {
  for (const key of candidates) {
    if (confirmed.has(key)) continue;
    const held = await db
      .query("nodes")
      .withIndex("by_workspace_storageKey", (q) => q.eq("workspaceId", row.workspaceId).eq("storageKey", key))
      .first();
    if (held === null) confirmed.add(key);
  }
  return [...confirmed];
}

/** One erased page's keys, added to the record. On the folder's last page (`done`) the record goes to the bucket half. */
export const append = internalMutation({
  args: { id: v.id("trashErasures"), keys: v.array(v.string()), done: v.boolean(), audit: v.boolean(), files: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, keys, done, audit, files }) => {
    const row = await ctx.db.get(id);
    if (row === null || !row.objectPending) return null;
    const confirmed = new Set(row.mirrorKeys === undefined ? keys : [...row.keys, ...keys]);
    const candidates = (row.mirrorKeys ?? row.keys).filter((key) => !confirmed.has(key));
    if (done) {
      await ctx.db.patch(id, { keys: [...confirmed], mirrorKeys: undefined, objectPending: undefined });
      // A lost earlier page and a delayed mirror look just like a missed restore here. Release only the object's
      // receipts. Keep the rest for settle, even if the bucket finishes this record before the mirror catches up.
      if (candidates.length > 0) {
        await ctx.db.insert("trashErasures", {
          workspaceId: row.workspaceId,
          folder: row.folder,
          path: row.path,
          keys: [],
          mirrorKeys: candidates,
          histories: [],
          claimedAt: row.claimedAt,
          attempts: 0,
          objectPending: true,
        });
      }
    } else {
      await ctx.db.patch(id, { keys: [...confirmed], mirrorKeys: candidates });
    }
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

/** A record whose folder the mirror no longer holds, nor anything under it, was erased by a run that did not live to say so: it goes to the bucket half. */
export const settle = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.number(),
  handler: async (ctx, { workspaceId }) => {
    let settled = 0;
    // A stopped copy keeps a folder's rows after the object erased it, and never holds one trashed since: its word
    // settles nothing. A record a run did not finish stays held (its bytes kept), and the next pass erases it again.
    if (await copyStale(ctx, workspaceId)) return settled;
    for (const row of await ctx.db.query("trashErasures").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect()) {
      if (row.objectPending !== true) continue;
      const held = await nodeAt(ctx.db, workspaceId, row.folder);
      if (held !== null && held.goneAt === undefined) continue;
      // The object removes a folder's deepest rows first and the folder itself last, so a missing folder row means the
      // erase finished; a row still under it (a folder the mirror never held a row for) says it did not.
      if ((await rowsAfter(ctx.db, workspaceId, row.folder, undefined, 1)).length > 0) continue;
      const confirmed = new Set<string>(row.mirrorKeys === undefined ? [] : row.keys);
      const keys = await completedKeys(ctx.db, row, confirmed, row.mirrorKeys ?? row.keys);
      await ctx.db.patch(row._id, { keys, mirrorKeys: undefined, objectPending: undefined });
      settled += 1;
    }
    return settled;
  },
});

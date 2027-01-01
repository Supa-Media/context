/**
 * Folders on Convex's own rows, for the worlds without a workspace object. Kept apart from the chats' homes
 * (`chatHomeRows.helpers.ts`): a file that mocks a module these reach would otherwise wait for itself to load.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { DatabaseReader, MutationCtx } from "../../_generated/server";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { insertFolder } from "../../functions/lib/nodes/standFolders";
import { folderChain } from "../../functions/lib/nodes/table";

/** `path`'s folder chain, outermost first, each with the row at it: what a move into `path` must stand. */
export async function chainAt(
  db: DatabaseReader,
  ws: Id<"workspaces">,
  path: string,
): Promise<{ path: string; row: Doc<"nodes"> | null }[]> {
  return await Promise.all(folderChain(path).map(async (folder) => ({ path: folder, row: await nodeAt(db, ws, folder) })));
}

/**
 * The folders of a chain (`chainAt`), outermost first: kept where a live folder stands, revived where a
 * tombstone held the name, created where nothing did. Answers the innermost folder's id. The caller has
 * refused a chain with a live file in it.
 */
export async function standFolders(
  ctx: MutationCtx,
  ws: Id<"workspaces">,
  chain: readonly { path: string; row: Doc<"nodes"> | null }[],
  now: number,
): Promise<Id<"nodes"> | undefined> {
  let parentId: Id<"nodes"> | undefined;
  for (const { path, row } of chain) {
    if (row !== null && row.kind === "folder") {
      const patch: Partial<Doc<"nodes">> = { observedAt: now, parentId };
      if (row.goneAt !== undefined) patch.goneAt = undefined;
      await ctx.db.patch(row._id, patch);
      parentId = row._id;
      continue;
    }
    // A tombstone file where a folder must stand: the name is free, so it goes.
    if (row !== null) await removeReplaced(ctx, row);
    parentId = await insertFolder(ctx, ws, path, parentId, now);
  }
  return parentId;
}

/**
 * Remove a row a move replaces, with the grants on it: they name a row that is gone. A tombstone a rule
 * named is re-derived onto the row now holding its name (`refreshSnapshot`, at the end of the move).
 */
export async function removeReplaced(ctx: MutationCtx, row: Doc<"nodes">): Promise<void> {
  for await (const grant of ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row._id))) await ctx.db.delete(grant._id);
  await ctx.db.delete(row._id);
}

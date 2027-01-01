/** A folder's row, for the two places Convex still makes one itself: the seed, and a new workspace's first meetings folder. */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { newNoteId } from "./noteIds";
import { nameOf } from "./table";
import { roleForNewFolder } from "./folderJobs";

export async function insertFolder(
  ctx: MutationCtx,
  ws: Id<"workspaces">,
  path: string,
  parentId: Id<"nodes"> | undefined,
  now: number,
): Promise<Id<"nodes">> {
  const role = await roleForNewFolder(ctx.db, ws, { path, kind: "folder", parentId });
  return await ctx.db.insert("nodes", {
    workspaceId: ws,
    noteId: newNoteId(),
    path,
    parentId,
    name: nameOf(path),
    kind: "folder",
    observedAt: now,
    ...(role === undefined ? {} : { role }),
  });
}

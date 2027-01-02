/**
 * The icon and emoji rows Convex held before the workspace's object owned them (`looks.ts`): read by the import that
 * ends before a carry, and by the carry itself. Nothing else reads them.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { DatabaseReader } from "../../../_generated/server";

/** Rows one read takes: past the icon file's own cap (`MAX_ICONS`), with removals, and any workspace's emoji. */
const READ_BOUND = 4_000;

/** A `null` icon is a removal made before the import. */
export async function iconRows(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"folderIcons">[]> {
  return await db
    .query("folderIcons")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))
    .take(READ_BOUND);
}

export async function emojiRows(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"customEmoji">[]> {
  return await db
    .query("customEmoji")
    .withIndex("by_workspace_name", (q) => q.eq("workspaceId", workspaceId))
    .take(READ_BOUND);
}

/**
 * A grant in Shared with me: a note or folder whose own list names the caller, in a workspace they are not in, as a
 * list item beside the shares (`./recipients.ts`). The workspace objects hold the grants (`./objectGrants.ts`).
 */

import { v, type Infer } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import { PERSONAL_HISTORY_FILE } from "../filesFns/visibility";

export const grantedItemValidator = v.object({
  kind: v.literal("grant"),
  workspaceId: v.id("workspaces"),
  slug: v.string(),
  displayName: v.string(),
  workspaceKind: v.union(v.literal("personal"), v.literal("shared")),
  /** The row's stable id, which `readGrantedNote` and `listGrantedFolder` take as `noteId`. */
  noteId: v.string(),
  /** The granted row's path, the locator the list shows and a folder's children are named by. */
  entryPath: v.string(),
  itemKind: v.union(v.literal("file"), v.literal("folder")),
  /** The account that wrote the grant, where the row records one; `null` otherwise. */
  sharedBy: v.union(v.id("users"), v.null()),
  sharedByHandle: v.union(v.string(), v.null()),
  sharedByName: v.union(v.string(), v.null()),
  /** The note's front-matter title or first heading, else its file name without `.md`. Never empty. */
  title: v.string(),
  /** When the grant was written. Sorts the list the way a share's mint time does. */
  createdAt: v.number(),
});

export type GrantedItem = Infer<typeof grantedItemValidator>;

/** The key one note is listed under, whichever way it reached the reader: a share and a grant on it are one row. */
export function itemKey(workspaceId: Id<"workspaces">, path: string): string {
  return `${workspaceId}\u0000${path}`;
}

/** A path's last segment, without `.md`: what a note is called when it has no title. The Tex history file is "Tex history". */
export function fallbackTitle(path: string, kind: "file" | "folder"): string {
  // The person's own chat with Tex, shared by name (`PERSONAL_HISTORY_FILE`): called what it is, never its file name.
  if (kind === "file" && path === PERSONAL_HISTORY_FILE) return "Tex history";
  const name = path.slice(path.lastIndexOf("/") + 1);
  return kind === "file" ? name.replace(/\.md$/i, "") : name;
}

/**
 * Where one folder's listing is asked for when the file browser loads it (`listFiles` in `useFileActions.ts`).
 *
 * - **The workspace's object serves its tree** (`objectServes`, learned from the live tree's socket): the
 *   `files.listFiles` action only. Its barrier lists the folder in the object (`lib/nodes/treeReads.ts`
 *   `oneFolder`, `objectTreeStore.ts` `objectFolderListing`), so nothing reads Convex's `nodes` copy for it. That
 *   copy is what the off-Convex project stops writing (`files.tree-copy-stopped`), and a reader left on it would
 *   list a stale folder once the copy stops.
 * - **Otherwise** (not switched over yet, or not known yet: the socket has not spoken): the Convex tree query
 *   (`nodesListing.listFolder`) first, as before, and the action when the query answers `null` or fails. The
 *   query answers `null` for a workspace on its object (`objectHomeNow`), so the first load of one, before its
 *   socket speaks, lists in the object too.
 *
 * A refusal from the action is the answer, never retried on the query.
 */
export interface FolderListingRoad<Args, Listing> {
  /** Whether the workspace's object serves its tree right now (`objectServes.ts`). */
  objectServes: (workspaceId: string) => boolean;
  /** Convex's `nodesListing.listFolder`: `null` where the tree does not serve the workspace. */
  fromTree: (args: Args) => Promise<Listing | null>;
  /** The `files.listFiles` action, which lists in the object first. */
  fromAction: (args: Args) => Promise<Listing>;
}

export async function listOneFolder<Args extends { workspaceId: string }, Listing>(
  args: Args,
  road: FolderListingRoad<Args, Listing>,
): Promise<Listing> {
  if (road.objectServes(args.workspaceId)) return await road.fromAction(args);
  let listing: Listing | null = null;
  try {
    listing = await road.fromTree(args);
  } catch {
    // The action answers instead, from the same tree, and says why if it refuses.
  }
  return listing ?? (await road.fromAction(args));
}

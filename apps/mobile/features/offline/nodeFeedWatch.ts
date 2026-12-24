/**
 * Which workspaces read the control plane's change log (`nodesFeed.head`) for a device's copy (`useNodeFeed.ts`).
 *
 * The same wait the file browser's live tree keeps (`useLiveTree.ts` `convexWatches`): a workspace whose object
 * serves it never subscribes to Convex, so Convex is asked only once the object said it does not serve (or its
 * socket closed), or kept quiet past the grace. Without a gateway to ask, or offline, every workspace keeps the log
 * as before. Off Convex (SUPA-93): once the tree copy stops, `nodesFeed` no longer moves for a workspace on its
 * object, and even a brief subscription there is a stale read and a billed one.
 */
export function convexFeedIds(state: {
  workspaceIds: readonly string[];
  online: boolean;
  hasGateway: boolean;
  /** Workspaces whose object sent a head. */
  served: ReadonlySet<string> | ReadonlyMap<string, unknown>;
  /** Workspaces whose object said it does not serve them, or whose socket closed. */
  notServed: ReadonlySet<string>;
  /** Whether the grace for the current set has passed with no word. */
  waited: boolean;
}): string[] {
  const { workspaceIds, online, hasGateway, served, notServed, waited } = state;
  return workspaceIds.filter((workspaceId) => {
    if (!online || !hasGateway) return true;
    if (served.has(workspaceId)) return false;
    return waited || notServed.has(workspaceId);
  });
}

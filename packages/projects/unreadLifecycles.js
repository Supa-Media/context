/**
 * The lifecycles Projects' half of the workspace object has not read (`object/lifecycleAsks.js`), as the gateway's
 * `apps/unreadSheets.js` hands them over before a bot's check-in. The object keeps their steps in the bots' inboxes.
 */
export function unreadLifecycles(bots) {
  if (typeof bots.lifecycleStale !== "function" || typeof bots.lifecycleSaved !== "function") return null;
  return {
    unread: () => bots.lifecycleStale(),
    handOver: (path, text, version) => bots.lifecycleSaved(path, text, version),
  };
}

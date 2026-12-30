import { searchRollbackOn, searchServeConfigured } from "./searchSplitFlags.js";

// An edit on the live search route should reach that index without another
// search. Bound the wait behind the response: a busy object must not hold up
// the activity dot. A late alarm and the ordinary repair can safely overlap.
export async function scheduleSearch(store, workspaceId) {
  const reading = store.objectReading;
  if (reading?.workspaceId !== workspaceId || reading.home !== "object" || reading.behind !== false ||
      store.meaningOn !== true || store.searchRollback || !store.searchSplit?.freshen) return false;
  let timer;
  try {
    const result = await Promise.race([
      store.searchSplit.freshen(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 750); }),
    ]);
    return result?.scheduled === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function scheduleRefresh(store, workspaceId) {
  // Only a previously searched workspace. The gateway checks the routing list;
  // this object checks the deployment and its own identity again under exclusive().
  const declined = () => Response.json({ scheduled: false });
  if (!searchServeConfigured(store.env) || searchRollbackOn(store.env)) return declined();
  try {
    store.ensure();
    if (store.meta("wiped") === "1" || store.meta("workspaceId") !== workspaceId) return declined();
    const storage = store.state.storage;
    const at = Math.max(Date.now() + 5 * 60_000, Number(store.meta("alarm_floor") ?? 0));
    const held = await storage.getAlarm();
    if (held === null || held > at) await storage.setAlarm(at);
    return Response.json({ scheduled: true });
  } catch {
    return declined();
  }
}

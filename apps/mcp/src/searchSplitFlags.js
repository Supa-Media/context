/**
 * Rollback switches for moving searches to `SearchStore` (SUPA-461, design.md section 5).
 *
 * `CONTEXT_SEARCH_SPLIT_SERVE` covers which workspaces route grep, word and meaning searches to their `SearchStore`:
 * `on` for every workspace, or a comma list of workspace names (`@supa,@alice`) to route those first. Anything else,
 * unset included, leaves every search on today's path. The routing flag is only read by the gateway; the SearchStore
 * itself is enabled for serving ops when the outbox is on and either this var is set or shadow is on.
 *
 * `CONTEXT_SEARCH_SPLIT_ROLLBACK` is the catch-up switch for switching back: once old index builds have stopped,
 * the old path's indexes may be stale. While it is `on`, an old-path search that cannot be served answers busy and
 * sends a catch-up build behind the response, never the gateway's note-by-note or scan fallback (design.md 2.6).
 */

export const SEARCH_SERVE_ENV = "CONTEXT_SEARCH_SPLIT_SERVE";
export const SEARCH_ROLLBACK_ENV = "CONTEXT_SEARCH_SPLIT_ROLLBACK";
const NAME = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

/** Whether `CONTEXT_SEARCH_SPLIT_SERVE` covers the workspace named `workspaceSlug`. */
export function searchServeCover(env, workspaceSlug) {
  const value = typeof env?.[SEARCH_SERVE_ENV] === "string" ? env[SEARCH_SERVE_ENV].trim().toLowerCase() : "";
  if (value === "" || value === "off") return false;
  if (value === "on") return true;
  const slug = typeof workspaceSlug === "string" ? workspaceSlug.toLowerCase() : null;
  if (slug === null) return false;
  return value
    .split(",")
    .map((name) => NAME.exec(name.trim())?.[1] ?? null)
    .includes(slug);
}

/** Whether `session`'s workspace routes searches to SearchStore. */
export function searchServeOn(env, session) {
  return searchServeCover(env, session?.workspaceSlug);
}

/** Whether the deployment configures routing at all (for SearchStore's serving ops). */
export function searchServeConfigured(env) {
  const value = typeof env?.[SEARCH_SERVE_ENV] === "string" ? env[SEARCH_SERVE_ENV].trim().toLowerCase() : "";
  return value !== "" && value !== "off";
}

/** Whether the gateway is in the switch-back catch-up window (old indexes may be stale; answer busy, never fall back). */
export function searchRollbackOn(env) {
  return env?.[SEARCH_ROLLBACK_ENV] === "on";
}

/** Whether this SearchStore may serve searches: routing is configured (which turns the outbox on), or shadow is on with the outbox. */
export function searchStoreServing(env) {
  return searchServeConfigured(env) || (env?.CONTEXT_SEARCH_OUTBOX === "on" && env?.CONTEXT_SEARCH_SPLIT_SHADOW === "on");
}

/**
 * Whether a request's store may route word or meaning search to SearchStore: only where the notes live in their
 * object and the binding is not behind (objectReader would refuse the object path). A store without session
 * metadata (unit tests, a direct caller) has no such refusal and may route.
 */
export function searchRouteAllowed(store) {
  const reading = store?.objectReading;
  if (reading === undefined || reading === null) return true;
  return reading.home === "object" && reading.behind !== true;
}

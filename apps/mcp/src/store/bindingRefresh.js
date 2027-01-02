/**
 * How often a workspace's kept binding is refreshed behind the response (`sessionStore.js` `refreshBehind`).
 *
 * A binding past `REFRESH_MS` is still served from the workspace's object, and the control plane's `/gateway/binding`
 * is asked behind the response so the next request finds a fresh copy (`store/objectBinding.js`). Without a gate, every
 * request that finds the copy past that age asks again: about 5,100 control-plane calls a day in production (Worker logs,
 * 2026-12-08 to 12-09), several at once for a busy workspace, and during a Convex slow stretch each one waits out the
 * 8 s abort and Convex reports "Client disconnected" (SUPA-180, option A).
 *
 * With `BINDING_REFRESH_SPACING=on`, one isolate starts at most one refresh per workspace per `REFRESH_SPACING_MS`,
 * and after a refresh fails it waits `REFRESH_BACKOFF_MS` before trying again. Nothing here decides who may read: the
 * object still judges membership and rules on every request, and a served copy is bounded by `SERVE_STALE_MS` as
 * before; a skipped refresh only means the next request may also be served the kept copy and ask again.
 */

/** At most one refresh per workspace per isolate in this long. */
export const REFRESH_SPACING_MS = 60 * 1000;
/** After a refresh failed (a timeout, a control-plane error), the next one waits this long. */
export const REFRESH_BACKOFF_MS = 5 * 60 * 1000;
/** Workspaces remembered per isolate; the oldest is forgotten past this. */
const REMEMBERED = 500;

/** workspaceId -> the time before which no new refresh starts. */
const notBefore = new Map();

/** Whether the gate is on for this Worker (off unless `BINDING_REFRESH_SPACING` is `on`). */
export function refreshSpacingOn(env) {
  return env?.BINDING_REFRESH_SPACING === "on";
}

/**
 * Whether a refresh of `workspaceId` may start now. When it may, the slot is taken: a second caller in the same
 * spacing is told no. Always yes with the gate off.
 */
export function mayRefresh(env, workspaceId, now = Date.now()) {
  if (!refreshSpacingOn(env)) return true;
  if (typeof workspaceId !== "string" || workspaceId === "") return true;
  const until = notBefore.get(workspaceId);
  if (Number.isFinite(until) && now < until) return false;
  notBefore.delete(workspaceId);
  notBefore.set(workspaceId, now + REFRESH_SPACING_MS);
  while (notBefore.size > REMEMBERED) notBefore.delete(notBefore.keys().next().value);
  return true;
}

/** A refresh of `workspaceId` ended; after a failure the next one waits `REFRESH_BACKOFF_MS`. */
export function refreshEnded(env, workspaceId, ok, now = Date.now()) {
  if (!refreshSpacingOn(env) || ok || typeof workspaceId !== "string" || workspaceId === "") return;
  notBefore.delete(workspaceId);
  notBefore.set(workspaceId, now + REFRESH_BACKOFF_MS);
  while (notBefore.size > REMEMBERED) notBefore.delete(notBefore.keys().next().value);
}

/** For tests: forget every workspace. */
export function forgetRefreshes() {
  notBefore.clear();
}

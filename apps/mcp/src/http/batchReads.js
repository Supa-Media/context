/**
 * Whether a request's reads of its workspace object go in as few calls as they can (gateway object overload,
 * 2026-12-09, `projects/gateway-do-overload`): `/files/read-many` as one lookup and one read for the whole batch
 * (`live/noteReadManyRoute.js`), and an MCP notification or ping answered without opening the store at all
 * (`http/mcpRoute.js`), and the control plane's tree listing (`ws.rows.files`) kept in the workspace object until
 * anything there changes (`workspaceStore/treeFilesCache.js`), and a folder page's props asked in as few calls as the
 * object takes (`live/folderNotesRoute.js`), and the built-in jobs' folders asked once per read-only tool call
 * (`http/jobsOnce.js`).
 *
 * Off unless the deployment's `CONTEXT_BATCH_READS` turns it on: `on` for every workspace, or a list of workspace
 * names (`@supa,@alice`) to try it on those first. Anything else, unset included, is off.
 */

const NAME = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

/** Whether `CONTEXT_BATCH_READS` in `env` covers `session`'s workspace. */
export function batchReadsOn(env, session) {
  return batchReadsCover(env, session?.workspaceSlug);
}

/**
 * Whether `CONTEXT_BATCH_READS` in `env` covers the workspace named `slug`. The workspace object asks this too, by
 * its own handle, before it keeps its tree listing between calls (`workspaceStore/treeFilesCache.js`).
 */
export function batchReadsCover(env, workspaceSlug) {
  const value = typeof env?.CONTEXT_BATCH_READS === "string" ? env.CONTEXT_BATCH_READS.trim().toLowerCase() : "";
  if (value === "") return false;
  if (value === "on") return true;
  const slug = typeof workspaceSlug === "string" ? workspaceSlug.toLowerCase() : null;
  if (slug === null) return false;
  return value
    .split(",")
    .map((name) => NAME.exec(name.trim())?.[1] ?? null)
    .includes(slug);
}

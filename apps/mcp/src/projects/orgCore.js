/**
 * `CONTEXT_ORG_CORE` (SUPA-228 Step 0, `projects/organization-and-authority/brief.md`): the shared core of positions
 * and authority, Executive assistant powers first. Off unless the deployment turns it on: `on` for every workspace,
 * or a list of workspace names (`@supa,@alice`). Anything else, unset included, is off, and off restores today's
 * behaviour: a chart that carries assistant powers is refused, and nothing reads them.
 */
const NAME = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

/** Whether `CONTEXT_ORG_CORE` in `env` covers the workspace named `workspaceSlug`. */
export function orgCoreOn(env, workspaceSlug) {
  const value = typeof env?.CONTEXT_ORG_CORE === "string" ? env.CONTEXT_ORG_CORE.trim().toLowerCase() : "";
  if (value === "" || value === "off") return false;
  if (value === "on") return true;
  const slug = typeof workspaceSlug === "string" ? workspaceSlug.trim().toLowerCase().replace(/^@/, "") : "";
  if (!slug) return false;
  return value
    .split(/[\s,]+/)
    .map((name) => NAME.exec(name)?.[1] ?? null)
    .includes(slug);
}

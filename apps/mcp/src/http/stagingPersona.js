/**
 * THE ONE PERSON TEX'S STAGING WORKER MAY REACH ON THIS DEPLOYMENT (Billy's condition, 2026-12-03: when staging Tex runs
 * on production Context, it reaches one staff-owned test persona with synthetic data and nothing else).
 *
 * `TEX_STAGING_PERSONA` names it as `<user id> <personal workspace id>`, set by an admin in the gateway's settings and
 * never in this repository. Unset, or not two ids, it names nobody, so every staging entrypoint (`TexMcpStaging`,
 * `TexTextsStaging`, `GatewayStaging` in `index.js`) refuses everyone: the entrypoints are inert until it is set.
 *
 * A session passes only when it acts as that user, in that workspace, and reaches no other workspace at all, so a
 * persona later added to a shared workspace stops passing rather than carrying staging into it.
 *
 * And only when the control plane says that user is the staging test account (`texLivePersona` on the session): its
 * account's address is the control plane's `TEX_LIVE_EMAIL` (Seyi approved the staging checks, 2026-12-05). Ids alone
 * can't say whose account they are, so a setting that named a staff member's ids would otherwise hand staging that
 * person. The control plane checks the address itself; nothing here reads or holds it.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** `{ userId, workspaceId }` from the setting, or `null`. */
export function stagingPersonaOf(env) {
  const raw = typeof env?.TEX_STAGING_PERSONA === "string" ? env.TEX_STAGING_PERSONA.trim() : "";
  const [userId, workspaceId, extra] = raw.split(/\s+/);
  if (extra !== undefined || !ID.test(userId ?? "") || !ID.test(workspaceId ?? "")) return null;
  return { userId, workspaceId };
}

/** Whether `session` is the persona's own, reaching its own workspace and nothing else. */
export function isStagingPersonaSession(session, env) {
  return stagingPersonaCheckFailed(session, env) === null;
}

/**
 * Which of the persona checks `session` fails, or null when it passes: a fixed word, never an id, so a refusal can say
 * why to the staging Worker that asked (and Tex Live can print it) without naming anyone.
 */
export function stagingPersonaCheckFailed(session, env) {
  const persona = stagingPersonaOf(env);
  if (persona === null) return "persona_unset";
  if (session === null || typeof session !== "object") return "no_session";
  if (session.actorUserId !== persona.userId) return "not_persona_user";
  if (session.workspaceId !== persona.workspaceId) return "not_persona_workspace";
  if (session.texLivePersona !== true) return "not_test_account";
  const reached = Array.isArray(session.workspaces) ? session.workspaces : [];
  return reached.every((entry) => entry?.workspaceId === persona.workspaceId) ? null : "reaches_other_workspaces";
}

/** Whether a texts session ask names the persona's personal workspace. */
export function isStagingPersonaWorkspace(workspaceId, env) {
  const persona = stagingPersonaOf(env);
  return persona !== null && workspaceId === persona.workspaceId;
}

/**
 * The persona's session narrowed to its own workspace, before the door checks it. A person object's session also
 * reaches the workspace every account reaches (`@context-lc`, its pinned row, `workspaceStore/personRows.js`), so the
 * persona was refused as `reaches_other_workspaces` (2026-12-06). Dropping every other entry keeps staging to the
 * persona's own workspace (Billy's condition) by narrowing rather than refusing. Only the persona's own session (its
 * user and workspace both) is narrowed; anyone else's is left for the check to refuse.
 */
export function narrowedToPersona(session, env) {
  const persona = stagingPersonaOf(env);
  if (persona === null || session === null || typeof session !== "object") return session;
  if (session.actorUserId !== persona.userId || session.workspaceId !== persona.workspaceId || !Array.isArray(session.workspaces)) return session;
  session.workspaces = session.workspaces.filter((entry) => entry?.workspaceId === persona.workspaceId);
  return session;
}

export const STAGING_REFUSED = (check = null) =>
  Response.json({ error: check === null ? "forbidden" : `staging_${check}`, reason: "staging_reaches_only_its_persona" }, { status: 403 });

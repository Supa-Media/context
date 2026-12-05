/**
 * The texting doors (`/agent-texts/*`, `agentWorkerRoute` in `http.ts`) for Tex's staging Worker, held to one staff
 * test persona (Billy's condition, 2026-12-03: staging Tex on production Context reaches that persona and nothing
 * else).
 *
 * Staging carries a secret of its own, `STAGING_AGENT_WORKER_SECRET`, never the production texting Worker's. A request
 * carrying it is answered only when every person, workspace and phone its body names is the persona's:
 *
 *  - `TEX_STAGING_PERSONA` names the persona as `<user id> <personal workspace id>`, set by an admin, never in this
 *    repository. Unset, the staging secret opens nothing.
 *  - A phone must be a fictional 555-01XX number, which no real person holds: the persona links a fresh one per run.
 *  - A body naming a group, a chat or a line, or naming no subject at all (a "what is due" sweep), is refused, so no
 *    route can hand staging a list of other people.
 */

import { badRequest, json, readJsonBody, requestIsFromAgentWorker, requestIsFromStagingAgentWorker } from "./gatewayAuth";

export { requestIsFromAgentWorker, requestIsFromStagingAgentWorker };


const ID = /^[A-Za-z0-9_-]{1,128}$/;
const FICTIONAL_PHONE = /^\+1\d{3}55501\d{2}$/;
const PERSON_KEYS = new Set(["userId", "actorUserId", "ownerUserId"]);
const WORKSPACE_KEYS = new Set(["personalWorkspaceId", "workspaceId"]);
const PHONE_KEYS = new Set(["phone", "from", "to"]);
const REFUSED_KEYS = new Set(["groupId", "groupIds", "chatId", "texChatId", "line", "phones", "userIds", "workspaceIds"]);

export function stagingPersonaOf(env: Record<string, string | undefined>): { userId: string; workspaceId: string } | null {
  const raw = (env.TEX_STAGING_PERSONA ?? "").trim();
  const [userId, workspaceId, extra] = raw.split(/\s+/);
  if (extra !== undefined || !ID.test(userId ?? "") || !ID.test(workspaceId ?? "")) return null;
  return { userId, workspaceId };
}

/** Whether a staging texting request's body names the persona alone. */
export function stagingBodyIsPersonaOnly(body: Record<string, unknown>, env: Record<string, string | undefined>): boolean {
  const persona = stagingPersonaOf(env);
  if (persona === null) return false;
  let named = false;
  for (const [key, value] of Object.entries(body)) {
    if (REFUSED_KEYS.has(key)) return false;
    if (PERSON_KEYS.has(key)) {
      if (value !== persona.userId) return false;
      named = true;
    } else if (WORKSPACE_KEYS.has(key)) {
      if (value !== persona.workspaceId) return false;
      named = true;
    } else if (PHONE_KEYS.has(key)) {
      if (typeof value !== "string" || !FICTIONAL_PHONE.test(value)) return false;
      named = true;
    }
  }
  return named;
}

/**
 * A texting door's body (`agentWorkerRoute` in `http.ts`), once the door has named which Worker's secret it carries:
 * production's is answered as before; staging's only for a body that names its persona alone.
 */
export async function agentWorkerBody(request: Request, door: "production" | "staging"): Promise<Record<string, unknown> | Response> {
  const body = await readJsonBody(request);
  if (body === null) return badRequest();
  if (door === "staging" && !stagingBodyIsPersonaOnly(body, process.env)) return json({ error: "forbidden" }, 403);
  return body;
}

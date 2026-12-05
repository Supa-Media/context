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
 *  - And the route must read that subject itself. A body is only a claim about what a request touches: a route that
 *    reads no subject of its own (`/agent-texts/phones`, `/agent-texts/routines/due`, `/agent-texts/jobs/linked`)
 *    answers for everyone whatever the body says, so naming the persona in a key it never reads proved nothing. Each
 *    route declares the body key it takes its subject from (`agentWorkerRoute`'s `stagingSubject` in `http.ts`), and
 *    one that declares none is closed to staging.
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
 * The body key a route takes its subject from, for the staging door (`agentWorkerRoute`'s `stagingSubject`). A route
 * that declares none reads no subject of its own, and staging never reaches it. Declare a key only where the handler
 * acts on that key alone: every other identifying field in the body is a claim nothing checks.
 */
export type StagingSubject = "userId" | "actorUserId" | "ownerUserId" | "personalWorkspaceId" | "workspaceId" | "phone" | "from" | "to";

/** Whether `body`'s own `subject` key names the persona (or a fictional phone), rather than merely carrying one. */
export function stagingBodyNamesPersona(
  body: Record<string, unknown>,
  subject: StagingSubject,
  env: Record<string, string | undefined>,
): boolean {
  const persona = stagingPersonaOf(env);
  if (persona === null) return false;
  const value = body[subject];
  if (PERSON_KEYS.has(subject)) return value === persona.userId;
  if (WORKSPACE_KEYS.has(subject)) return value === persona.workspaceId;
  // Named rather than left as the fallback, so a key added to the union later is refused until it is placed here.
  if (PHONE_KEYS.has(subject)) return typeof value === "string" && FICTIONAL_PHONE.test(value);
  return false;
}

/**
 * A texting door's body (`agentWorkerRoute` in `http.ts`), once the door has named which Worker's secret it carries:
 * production's is answered as before; staging's only for a route that reads a subject of its own, whose subject is the
 * persona, in a body that names nobody else.
 */
export async function agentWorkerBody(
  request: Request,
  door: "production" | "staging",
  subject: StagingSubject | null = null,
): Promise<Record<string, unknown> | Response> {
  const body = await readJsonBody(request);
  if (body === null) return badRequest();
  if (door === "staging") {
    const allowed = subject !== null && stagingBodyNamesPersona(body, subject, process.env) && stagingBodyIsPersonaOnly(body, process.env);
    if (!allowed) return json({ error: "forbidden" }, 403);
  }
  return body;
}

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
 *  - And the persona must be the staging test account (Seyi approved the staging checks, 2026-12-05): its account's
 *    address is the deployment's `TEX_LIVE_EMAIL`. Unset, or the ids naming any other account, a staff member's
 *    included, and the staging secret opens nothing (`isTexLivePersonaAccount`).
 */

import { internal } from "../../_generated/api";
import type { ActionCtx, QueryCtx } from "../../_generated/server";
import { badRequest, json, readJsonBody, requestIsFromAgentWorker, requestIsFromStagingAgentWorker } from "./gatewayAuth";
import { TEX_LIVE_FALLBACK_EMAIL, texLiveEmail } from "./reviewerPassword";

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

type StagingIdentity = { userId: string; workspaceId: string };

/** Whether a staging texting request's body names the persona alone. */
export function stagingBodyIsPersonaOnly(body: Record<string, unknown>, env: Record<string, string | undefined>): boolean {
  const persona = stagingPersonaOf(env);
  return persona !== null && bodyNamesOnly(body, persona);
}

/** Whether every person, workspace and phone `body` names is `who`'s (or a fictional phone), and it names one. */
function bodyNamesOnly(body: Record<string, unknown>, persona: StagingIdentity): boolean {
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
 * Whether `userId` is the persona and its account is the staging test account: `TEX_LIVE_EMAIL` is set (not the
 * reserved fallback nobody holds) and the account's own address is exactly that. Every other answer is `false`, so a
 * persona setting that names a staff member, a customer or an account since given another address opens nothing.
 */
export async function isTexLivePersonaAccount(ctx: QueryCtx, userId: string, env: Record<string, string | undefined>): Promise<boolean> {
  const persona = stagingPersonaOf(env);
  if (persona === null || userId !== persona.userId) return false;
  const address = texLiveEmail(env);
  if (address === TEX_LIVE_FALLBACK_EMAIL) return false;
  const id = ctx.db.normalizeId("users", userId);
  if (id === null) return false;
  const email = (await ctx.db.get(id))?.email?.trim().toLowerCase();
  return email === address;
}

/** The same question from an action: asked only when `userId` is the persona's, so nobody else's request reads a row. */
export async function personaIsTexLive(ctx: ActionCtx, userId: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const persona = stagingPersonaOf(env);
  if (persona === null || userId !== persona.userId) return false;
  return await ctx.runQuery(internal.functions.texStagingPersona.personaIsTexLive, { userId });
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
  return persona !== null && bodyNamesAs(body, subject, persona);
}

/** Whether `body`'s own `subject` key names `persona` (or, for a phone key, a fictional phone). */
function bodyNamesAs(body: Record<string, unknown>, subject: StagingSubject, persona: StagingIdentity): boolean {
  const value = body[subject];
  if (PERSON_KEYS.has(subject)) return value === persona.userId;
  if (WORKSPACE_KEYS.has(subject)) return value === persona.workspaceId;
  // Named rather than left as the fallback, so a key added to the union later is refused until it is placed here.
  if (PHONE_KEYS.has(subject)) return typeof value === "string" && FICTIONAL_PHONE.test(value);
  return false;
}

/**
 * Named developers on Tex's staging Worker (Billy's four conditions, 2026-12-05; off until an admin names one, and
 * never turned on before Sayo's own words): `TEX_STAGING_DEVELOPERS`, comma-separated `<user id> <personal workspace
 * id>` entries, the same value as the gateway's (`apps/mcp/src/http/stagingDevelopers.js`). A malformed entry makes
 * the list nobody. A developer is reached only by their own ids, never by a phone: a real phone is never opened to
 * staging, and a fictional one is the persona's.
 */
export function stagingDevelopersOf(env: Record<string, string | undefined>): StagingIdentity[] {
  const raw = (env.TEX_STAGING_DEVELOPERS ?? "").trim();
  if (raw === "") return [];
  const entries = raw.split(",").map((entry) => entry.trim().split(/\s+/));
  if (entries.length > 20) return [];
  const developers: StagingIdentity[] = [];
  for (const [userId, workspaceId, extra] of entries) {
    if (extra !== undefined || !ID.test(userId ?? "") || !ID.test(workspaceId ?? "")) return [];
    developers.push({ userId, workspaceId });
  }
  return developers;
}

/** Whether a staging body's own person or workspace subject is one named developer's, and it names nobody else. */
export function stagingBodyIsDeveloperOnly(body: Record<string, unknown>, subject: StagingSubject | null, env: Record<string, string | undefined>): boolean {
  if (subject === null || PHONE_KEYS.has(subject)) return false;
  if (Object.keys(body).some((key) => PHONE_KEYS.has(key))) return false;
  return stagingDevelopersOf(env).some((developer) => bodyNamesAs(body, subject, developer) && bodyNamesOnly(body, developer));
}

/**
 * A texting door's body (`agentWorkerRoute` in `http.ts`), once the door has named which Worker's secret it carries:
 * production's is answered as before; staging's only for a route that reads a subject of its own, whose subject is the
<<<<<<< HEAD
 * persona, in a body that names nobody else, while the persona is the staging test account; or a named developer's own
 * ids, likewise alone (`stagingBodyIsDeveloperOnly`).
=======
 * persona, in a body that names nobody else, while the persona is the staging test account.
>>>>>>> origin/main
 */
export async function agentWorkerBody(
  ctx: ActionCtx,
  request: Request,
  door: "production" | "staging",
  subject: StagingSubject | null = null,
): Promise<Record<string, unknown> | Response> {
  const body = await readJsonBody(request);
  if (body === null) return badRequest();
  if (door === "staging") {
    const persona = stagingPersonaOf(process.env);
<<<<<<< HEAD
    const asPersona =
=======
    const allowed =
>>>>>>> origin/main
      persona !== null &&
      subject !== null &&
      stagingBodyNamesPersona(body, subject, process.env) &&
      stagingBodyIsPersonaOnly(body, process.env) &&
      (await personaIsTexLive(ctx, persona.userId));
<<<<<<< HEAD
    if (!asPersona && !stagingBodyIsDeveloperOnly(body, subject, process.env)) return json({ error: "forbidden" }, 403);
=======
    if (!allowed) return json({ error: "forbidden" }, 403);
>>>>>>> origin/main
  }
  return body;
}

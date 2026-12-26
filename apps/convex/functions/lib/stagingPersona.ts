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
import { hashToken } from "./crypto";
import { TEX_LIVE_FALLBACK_EMAIL, texLiveEmail } from "./reviewerPassword";
import { isFictionalPhone } from "./testAccounts";

export { requestIsFromAgentWorker, requestIsFromStagingAgentWorker };


const ID = /^[A-Za-z0-9_-]{1,128}$/;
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

/**
 * Whether a person key names the persona. `userId` may also be the persona's personal workspace id: the job routes read
 * a personal workspace's id as its owner (`texJobGrants.ts` `resolveGrantUserId`), and Tex's form wake asks for a grant
 * that way (`TexRoutines.formRows`), so on staging every form wake was refused before it reached the route.
 */
function namesPersonaAsPerson(key: string, value: unknown, persona: StagingIdentity): boolean {
  return value === persona.userId || (key === "userId" && value === persona.workspaceId);
}

/** Whether every person, workspace and phone `body` names is `who`'s (or a fictional phone), and it names one. */
function bodyNamesOnly(body: Record<string, unknown>, persona: StagingIdentity): boolean {
  let named = false;
  for (const [key, value] of Object.entries(body)) {
    if (REFUSED_KEYS.has(key)) return false;
    if (PERSON_KEYS.has(key)) {
      if (!namesPersonaAsPerson(key, value, persona)) return false;
      named = true;
    } else if (WORKSPACE_KEYS.has(key)) {
      if (value !== persona.workspaceId) return false;
      named = true;
    } else if (PHONE_KEYS.has(key)) {
      if (!isFictionalPhone(value)) return false;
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
export type StagingSubject = "userId" | "actorUserId" | "ownerUserId" | "personalWorkspaceId" | "workspaceId" | "phone" | "from" | "to" | "accessToken";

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
  if (PERSON_KEYS.has(subject)) return namesPersonaAsPerson(subject, value, persona);
  if (WORKSPACE_KEYS.has(subject)) return value === persona.workspaceId;
  // Named rather than left as the fallback, so a key added to the union later is refused until it is placed here.
  if (PHONE_KEYS.has(subject)) return isFictionalPhone(value);
  return false;
}

/**
 * Named developers on Tex's staging Worker (Billy's four conditions, 2026-12-05; off until an admin names one, and
 * never turned on before Sayo's own words): `TEX_STAGING_DEVELOPERS`, comma-separated `<user id> <personal workspace
 * id>` entries, the same value as the gateway's (`apps/mcp/src/http/stagingDevelopers.js`). A malformed entry makes
 * the list nobody. A developer is reached by their own ids or by a phone linked to their own account, so they can text
 * staging Tex from their own phone (`stagingBodyIsDeveloperOnly`); a fictional phone stays the persona's.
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

/**
 * Whether a staging body names one named developer and nobody else: its own `subject` is that developer's user or
 * workspace id, or a phone linked to their own account (`phoneLinks`, which the phone's holder proved by texting a code
 * from it), and every other person, workspace and phone it names is theirs too. A phone linked to nobody, to someone
 * not on the list, or to more than one account names nobody. Nothing is looked up while the list is empty.
 */
export async function stagingBodyIsDeveloperOnly(
  ctx: ActionCtx,
  body: Record<string, unknown>,
  subject: StagingSubject | null,
  env: Record<string, string | undefined>,
  { developerPhone = false }: { developerPhone?: boolean } = {},
): Promise<boolean> {
  const developers = stagingDevelopersOf(env);
  if (developers.length === 0 || subject === null) return false;
  // Only a route that opts in is reached by a phone (`agentWorkerRoute`'s `developerPhone` in `http.ts`).
  if (!developerPhone && (PHONE_KEYS.has(subject) || Object.keys(body).some((key) => PHONE_KEYS.has(key)))) return false;
  const owners = new Map<string, string | null>();
  const ownerOf = async (phone: unknown): Promise<string | null> => {
    if (typeof phone !== "string" || phone.length > 32) return null;
    if (!owners.has(phone)) owners.set(phone, await ctx.runQuery(internal.functions.texStagingPersona.phoneOwner, { phone }));
    return owners.get(phone) ?? null;
  };
  let developer: StagingIdentity | undefined;
  if (subject === "accessToken") {
    // The Lab's own routes (`lab-who`, `lab-own-chat`, `lab-group-session`), which answer only about the token's own person: the token must
    // be a live grant of a named developer (Dev, 2026-12-13: tex_dev test chats on staging, as that developer's own 1:1).
    const token = body.accessToken;
    if (typeof token !== "string" || token.length < 16 || token.length > 4096) return false;
    const who = await ctx.runQuery(internal.functions.labWho.who, { hashedAccessToken: await hashToken(token) });
    developer = who.status === "ok" ? developers.find((d) => d.userId === who.userId) : undefined;
  } else if (PHONE_KEYS.has(subject)) {
    const owner = await ownerOf(body[subject]);
    developer = developers.find((d) => d.userId === owner);
  } else {
    developer = developers.find((d) => bodyNamesAs(body, subject, d));
  }
  if (developer === undefined) return false;
  for (const [key, value] of Object.entries(body)) {
    if (REFUSED_KEYS.has(key)) return false;
    if (PERSON_KEYS.has(key) && value !== developer.userId) return false;
    if (WORKSPACE_KEYS.has(key) && value !== developer.workspaceId) return false;
    if (PHONE_KEYS.has(key) && (await ownerOf(value)) !== developer.userId) return false;
  }
  return true;
}

/** The simulator's group ids (Tex's `simulatedGroup.ts` `SIM_GROUP_ID`): minted there, never a real chat's. */
const SIM_GROUP_ID = /^sim-group-[0-9a-f]{32}$/;
/** What a simulated group's turn may send; anything else (a workspace named, an unknown key) is refused. */
const SIM_GROUP_KEYS = new Set(["line", "groupId", "sender", "participants", "command", "mint", "routine", "asked", "listed", "readAt"]);
/** The commands a simulated group may carry: none that shares a workspace or a mailbox with the chat. */
const SIM_GROUP_COMMANDS = new Set(["stop", "start", "speaks_up"]);

/**
 * Whether a staging body is the Tex simulator's group of fictional phones, the persona's own (`/agent-texts/group`
 * alone opts in, `agentWorkerRoute`'s `simulatedGroup` in `http.ts`). Every phone in it, the sender's included, is a
 * fictional 555-01XX number linked to the persona's account or to nobody, at least one is the persona's, the group is
 * one the simulator minted, it carries no command that shares anything, and the persona is the staging test account.
 * So the chat's people are the persona alone, and no real person's chat, workspace or mailbox is reached.
 */
export async function stagingBodyIsSimulatedGroup(ctx: ActionCtx, body: Record<string, unknown>, env: Record<string, string | undefined>): Promise<boolean> {
  // Fails closed (Billy's condition 1): a number out of range or unreadable, or a lookup that errors, refuses.
  try {
    const persona = stagingPersonaOf(env);
    if (persona === null) return false;
    if (Object.keys(body).some((key) => !SIM_GROUP_KEYS.has(key))) return false;
    if (typeof body.groupId !== "string" || !SIM_GROUP_ID.test(body.groupId)) return false;
    const command = body.command as { kind?: unknown } | undefined;
    if (command !== undefined && (typeof command !== "object" || command === null || !SIM_GROUP_COMMANDS.has(command.kind as string))) return false;
    const participants = body.participants;
    if (!Array.isArray(participants) || participants.length === 0 || participants.length > 9) return false;
    // Tex's own line in the group is the simulator's fictional one too, and so is the sender and every participant.
    if (![body.line, body.sender, ...participants].every((phone) => isFictionalPhone(phone))) return false;
    // The list a turn read, when it sends one, holds only the line and the people the turn already named.
    const { listed, readAt } = body;
    if (readAt !== undefined && typeof readAt !== "number") return false;
    if (listed !== undefined && (!Array.isArray(listed) || listed.length > 10 || !listed.every((phone) => phone === body.line || phone === body.sender || participants.includes(phone)))) return false;
    let personaHolds = false;
    for (const phone of new Set([body.sender as string, ...(participants as string[])])) {
      if (phone === body.line) continue;
      const owners = await ctx.runQuery(internal.functions.texStagingPersona.phoneOwners, { phone });
      if (!Array.isArray(owners) || owners.some((owner) => owner !== persona.userId)) return false;
      if (owners.includes(persona.userId)) personaHolds = true;
    }
    return personaHolds && (await personaIsTexLive(ctx, persona.userId));
  } catch {
    return false;
  }
}

/** What decide's gate and usage report name for a group (`gatewayRoutes/textDecideMeter.ts`): the chat and counts. */
const SIM_GROUP_ROW_KEYS = new Set(["chat", "style", "line", "sender", "calls", "failed", "refused", "questions", "chars", "ms"]);
const GROUP_STYLES = new Set(["quiet", "attentive", "followAlong", "helpful"]);

/**
 * Whether a staging body is decide's gate or usage report for a simulated group already let in (the gate
 * and `/usage` alone opt in, `agentWorkerRoute`'s `simulatedGroupRow` in `http.ts`): a group style, a `sim-group-` id,
 * the simulator's fictional line (and sender, if named), and a `textGroups` row for that key marked `staging`, which only
 * `stagingBodyIsSimulatedGroup` makes. So it meters the persona's simulated chat and no real one. Fails closed.
 */
export async function stagingBodyIsSimulatedGroupRow(ctx: ActionCtx, body: Record<string, unknown>, env: Record<string, string | undefined>): Promise<boolean> {
  try {
    const persona = stagingPersonaOf(env);
    if (persona === null) return false;
    if (Object.keys(body).some((key) => !SIM_GROUP_ROW_KEYS.has(key))) return false;
    if (typeof body.style !== "string" || !GROUP_STYLES.has(body.style)) return false;
    if (typeof body.chat !== "string" || !SIM_GROUP_ID.test(body.chat)) return false;
    if (!isFictionalPhone(body.line)) return false;
    if (body.sender !== undefined && !isFictionalPhone(body.sender)) return false;
    const groupKey = await hashToken(`${body.line}:${body.chat}`);
    if (!(await ctx.runQuery(internal.functions.textGroupsStaging.isStagingGroup, { groupKey }))) return false;
    return await personaIsTexLive(ctx, persona.userId);
  } catch {
    return false;
  }
}

/**
 * Whether a staging body asks for a simulated group's home sign-in (`/agent-texts/group/home-session` alone opts in,
 * `agentWorkerRoute`'s `simulatedGroupHome` in `http.ts`; Sayo via Billy, 2026-12-08, the same six conditions as the
 * group's turn): exactly `{ line, groupId }`, a `sim-group-` id on the simulator's fictional line, whose `textGroups` row
 * is staging-only for the persona (marked `staging`, the persona its sponsor and only account, every other number
 * fictional), while the persona is the staging test account. A real chat's sign-in is never minted here. Fails closed.
 */
export async function stagingBodyIsSimulatedGroupHome(ctx: ActionCtx, body: Record<string, unknown>, env: Record<string, string | undefined>): Promise<boolean> {
  try {
    const persona = stagingPersonaOf(env);
    if (persona === null) return false;
    const keys = Object.keys(body);
    if (keys.length !== 2 || !keys.includes("line") || !keys.includes("groupId")) return false;
    if (typeof body.groupId !== "string" || !SIM_GROUP_ID.test(body.groupId)) return false;
    if (!isFictionalPhone(body.line)) return false;
    const groupKey = await hashToken(`${body.line}:${body.groupId}`);
    if (!(await ctx.runQuery(internal.functions.textGroupsStaging.isStagingGroup, { groupKey, heldBy: persona.userId }))) return false;
    return await personaIsTexLive(ctx, persona.userId);
  } catch {
    return false;
  }
}

/** Bodies the staging door let through as the simulator's group: an object nothing in a request body can name. */
const STAGING_SIMULATED_GROUP = new WeakSet<object>();

/** Whether the staging door passed `body` as the simulator's group, so what it writes is marked staging. */
export function isStagingSimulatedGroup(body: Record<string, unknown>): boolean {
  return STAGING_SIMULATED_GROUP.has(body);
}

/**
 * A texting door's body (`agentWorkerRoute` in `http.ts`), once the door has named which Worker's secret it carries:
 * production's is answered as before; staging's only for a route that reads a subject of its own, whose subject is the
 * persona, in a body that names nobody else, while the persona is the staging test account; or a named developer's own
 * ids, likewise alone (`stagingBodyIsDeveloperOnly`).
 */
export async function agentWorkerBody(
  ctx: ActionCtx,
  request: Request,
  door: "production" | "staging",
  subject: StagingSubject | null = null,
  { developerPhone = false, simulatedGroup = false, simulatedGroupRow = false, simulatedGroupHome = false }: { developerPhone?: boolean; simulatedGroup?: boolean; simulatedGroupRow?: boolean; simulatedGroupHome?: boolean } = {},
): Promise<Record<string, unknown> | Response> {
  const body = await readJsonBody(request);
  if (body === null) return badRequest();
  if (door === "staging") {
    const persona = stagingPersonaOf(process.env);
    const asPersona =
      persona !== null &&
      subject !== null &&
      stagingBodyNamesPersona(body, subject, process.env) &&
      stagingBodyIsPersonaOnly(body, process.env) &&
      (await personaIsTexLive(ctx, persona.userId));
    const asSimulatedGroup = simulatedGroup && !asPersona && (await stagingBodyIsSimulatedGroup(ctx, body, process.env));
    // Logged as staging, counts only (Billy's condition 4): never a number or an id.
    if (simulatedGroup) console.log(JSON.stringify({ event: "staging_simulated_group", outcome: asSimulatedGroup ? "allowed" : asPersona ? "persona" : "refused" }));
    if (asSimulatedGroup) STAGING_SIMULATED_GROUP.add(body);
    const asSimulatedGroupRow = simulatedGroupRow && !asPersona && (await stagingBodyIsSimulatedGroupRow(ctx, body, process.env));
    if (simulatedGroupRow) console.log(JSON.stringify({ event: "staging_simulated_group_meter", outcome: asSimulatedGroupRow ? "allowed" : "refused" }));
    const asSimulatedGroupHome = simulatedGroupHome && !asPersona && (await stagingBodyIsSimulatedGroupHome(ctx, body, process.env));
    if (simulatedGroupHome) console.log(JSON.stringify({ event: "staging_simulated_group_home", outcome: asSimulatedGroupHome ? "allowed" : "refused" }));
    if (!asPersona && !asSimulatedGroup && !asSimulatedGroupRow && !asSimulatedGroupHome && !(await stagingBodyIsDeveloperOnly(ctx, body, subject, process.env, { developerPhone }))) return json({ error: "forbidden" }, 403);
  }
  return body;
}

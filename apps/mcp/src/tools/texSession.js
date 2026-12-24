/**
 * `tex_session`: THE SESSION A TEXTED TURN RUNS ON IN TEX'S OWN WORKER, ANSWERED BY CONTEXT
 * (`docs/decisions/texting-assistant/tex-service.md`, "The main texted turn in Tex's Worker").
 *
 * In the gateway, `/agent` runs its turn on the session its token resolves to and a store this deployment decorated
 * (`http/requestStore.js`). A turn run in Tex's Worker (`Supa-Media/tex:tex/gateway/agent/turnHere.js`, behind
 * `TEX_TURN_HERE`) asks for those facts here first, so they are Context's, never Tex's or the chat object's:
 *
 *   - It is an action of the Tex service's door (`session.js` `callTexAction`), never a tool: through
 *     `callToolForSession` and `/mcp` it is an unknown tool, and only Tex's Worker holds the binding.
 *   - It answers the session the call's own token resolved to (`http/texMcpDoor.js`), and nothing else: it takes no
 *     arguments, so no workspace, person, context or grant can be named. Another person's token is answered with that
 *     person's own session, which is all that token could learn through `/mcp`.
 *   - Only a texting grant's (one person's, or a group chat's), a check-in's (`context_heartbeat`, one look minted
 *     by the control plane on one person's personal workspace, `Supa-Media/tex:tex/gateway/agent/heartbeatHere.js`), or a
 *     night's (`context_dreams`, `context_housekeeping`, one run minted the same way, `nightlyHere.js`), or a routine's
 *     (`context_routines`, the one grant per person and workspace a routine runs as its writer on, `routineHere.js`):
 *     the run this answers for is a text's, a check-in's, a night's or a routine's. With `bots.on-tex` on for its
 *     person, a bot's own run grant too (`context_bot_runner_<bot>`), for the bot's turn on Tex.
 *   - The answer is `texContract/turnSession.cjs` `turnSessionFacts`: the session's own fields as data, the
 *     deployment's search settings, whether the session may read the person's texts (`textsCleared`), and whether its
 *     grant reads only its chat's home (`readsAsChat`, the privacy engine's own answer). Never the token, which the
 *     session keeps unlisted.
 *   - For a person's own texting grant, `seals`: what the turn's own code made from `GATEWAY_SECRET` in-process and
 *     Tex's Worker never holds. `browser` is the person's browser tag (`texContract/browserOwner.cjs`), the one
 *     `vaultType.js` checks; `warm` is the key their warm copy is sealed with in the Worker (`agent/warmCopy.js`), an
 *     HMAC of the secret bound to this workspace, person and client, so it opens no other person's copy and no copy
 *     the gateway sealed. Neither is the secret, and neither is ever shown to a model. Null anywhere else.
 */

import { turnSessionFacts } from "../../../../packages/shared/src/texContract/turnSession.cjs";
import { textsCleared } from "../communications/messagesBackup.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { DREAMS_CLIENT_ID, HEARTBEAT_CLIENT_ID, HOUSEKEEPING_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { botOfRun } from "../botRunner/texBotCard.js";
import { flagOn } from "../flags.js";
import { toolError } from "./results.js";
import { ROUTINES_CLIENT_ID } from "./texTurn.js";
import { readsAsChat } from "../privacy/engine.js";
import { browserOwner } from "../../../../packages/shared/src/texContract/browserOwner.cjs";

export const TEX_SESSION_TOOL = "tex_session";

/** The grants a run in Tex's Worker runs on: a person's texting grant, a group chat's, a check-in's, a night's, or a routine's. */
const TURN_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, HEARTBEAT_CLIENT_ID, DREAMS_CLIENT_ID, HOUSEKEEPING_CLIENT_ID, ROUTINES_CLIENT_ID]);

/** The label a Worker's warm-copy key is made under: never the gateway's own (`warmCopy.js` `LABEL`). */
const WARM_WORKER_LABEL = "context-tex-warm-worker-v1";

/** The person's seals for a texting grant (`seals` above), or null: no secret here, or not a person's texting grant. */
async function sealsFor(env, session) {
  const secret = env?.GATEWAY_SECRET;
  if (typeof secret !== "string" || secret.length < 16 || session.actorClientId !== TEXTS_CLIENT_ID) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bound = `${WARM_WORKER_LABEL}:${session.workspaceId}:${session.actorUserId}:${session.actorClientId}`;
  const warm = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(bound)));
  return { browser: await browserOwner(env, session.actorUserId), warm: btoa(String.fromCharCode(...warm)) };
}

/**
 * One `tex_session` call on the door's session and store: `{}` → the session's facts, under `structuredContent`.
 * `door.env` is the gateway's env (`http/texMcpDoor.js`); without it (in-process) there are no seals.
 */
export async function texSessionAction(store, session, args, door = {}) {
  const given = args ?? {};
  if (given === null || typeof given !== "object" || Array.isArray(given) || Object.keys(given).length > 0) {
    return toolError(`${TEX_SESSION_TOOL} takes no arguments: it answers the grant's own session. Call it with {}.`);
  }
  // A bot's own run, once bots run on Tex for its person (SUPA-367): it learns its own session, and has no seals.
  const botRun = botOfRun(session) !== null && flagOn(session, "bots.on-tex");
  if (!TURN_CLIENTS.has(session?.actorClientId) && !botRun) {
    return toolError(`${TEX_SESSION_TOOL} answers a texting, check-in, nightly or routine grant's own session only: call it with the token the text came with.`);
  }
  const facts = turnSessionFacts(session, { searchSettings: store?.searchSettings ?? null, textsCleared: textsCleared(session), readsAsChat: readsAsChat(session?.grantedGroups) });
  // Rule A's `people` (each person's id and names) judge notes here, in the gateway; Tex reads only `roomRoles` and
  // `askerRole` (display names and roles), so another person's names never leave Context.
  if (Array.isArray(facts.session.workspaces)) facts.session.workspaces = facts.session.workspaces.map(({ people: _people, ...row }) => row);
  const seals = await sealsFor(door?.env ?? null, session).catch(() => null);
  return { content: [{ type: "text", text: JSON.stringify({ workspaceId: facts.session.workspaceId }) }], structuredContent: { ...facts, seals } };
}

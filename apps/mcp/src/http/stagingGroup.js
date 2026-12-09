/**
 * THE SIMULATOR'S GROUP ON TEX'S STAGING DOORS (Sayo's yes via Billy, 6:07 PM ET 2026-12-06, on six conditions).
 *
 * The same check guards `TexMcpStaging` (`texMcpDoor.js`), the door Tex's group turn calls since it runs in Tex's own
 * Worker; `GatewayStaging` is kept for the gateway's own routes.
 *
 * `GatewayStaging` admits the persona's own session (`stagingPersona.js`) and, here, one more: the grant a staging-only
 * group chat's turn is minted (`context_texts_group`), so a simulated group's model turn can reach the gateway's
 * `/agent`. It passes only when every one of these holds, and anything unreadable refuses (condition 1, fail closed):
 *
 *  - the grant acts as the persona's user, and the control plane says that user is the staging test account
 *    (`texLivePersona`), so a real person's group grant is refused (condition 2);
 *  - the control plane says the grant's chat is staging-only (`texStagingChat`, `gatewayRoutes/sessions.ts`): its
 *    `textGroups` row is marked `staging`, which only the staging door's simulated-group check makes, and every account
 *    in it is the test account and every number without one a fictional 555-0100 to 555-0199 (conditions 2 and 3);
 *  - every row it reaches is the persona's own workspace or that chat's own home, the one the control plane names with
 *    the word (`homeOnly`, same workspace and folder), exactly once, and its setup row, if any, is that same home: no
 *    other chat's home, pin folder or workspace;
 *  - the named developer list holds at most two entries (condition 5: Seyi and Sayo alone); a longer list shuts this
 *    door, whoever is on it. The list's members are an admin setting this code never reads by name.
 *
 * Each group grant the door is shown is logged as one fixed word, admitted or refused, never an id (condition 6).
 */

import { stagingPersonaOf } from "./stagingPersona.js";
import { stagingDevelopersOf } from "./stagingDevelopers.js";

const TEXTS_GROUP_CLIENT = "context_texts_group";
const MAX_DEVELOPERS = 2;

/** Whether `session` (as `session.js` serves it) is a group chat's grant at all: the one kind this check judges. */
export function isGroupSession(session) {
  return session !== null && typeof session === "object" && session.actorClientId === TEXTS_GROUP_CLIENT;
}

/**
 * Which check a group grant fails on `GatewayStaging`, or null when it passes: a fixed word, never an id.
 */
export function stagingGroupCheckFailed(session, env) {
  try {
    const persona = stagingPersonaOf(env);
    if (persona === null) return "persona_unset";
    if (!isGroupSession(session)) return "not_group";
    if (stagingDevelopersOf(env).length > MAX_DEVELOPERS) return "developer_list_wide";
    if (session.actorUserId !== persona.userId) return "not_persona_user";
    if (session.texLivePersona !== true) return "not_test_account";
    const staging = session.texStagingChat;
    if (typeof session.texChatId !== "string" || staging === null || typeof staging !== "object") return "not_staging_chat";
    if (typeof staging.workspaceId !== "string" || typeof staging.chatHome !== "string") return "not_staging_chat";
    const own = (row) => row?.workspaceId === persona.workspaceId;
    // The staging chat's own home, as the control plane named it: never another chat's.
    const home = (row) => row?.homeOnly === true && row.workspaceId === staging.workspaceId && row.chatHome === staging.chatHome;
    const reached = session.workspaces;
    if (!Array.isArray(reached) || reached.length === 0) return "reaches_other_workspaces";
    if (!reached.every((row) => own(row) || home(row))) return "reaches_other_workspaces";
    if (reached.filter(home).length !== 1) return "reaches_other_workspaces";
    const setup = session.setupReach;
    if (setup !== null && setup !== undefined && !home(setup)) return "reaches_other_workspaces";
    return null;
  } catch {
    return "unreadable";
  }
}

/**
 * Logs one group grant's outcome on a staging door (`gateway`, or `tex_mcp`, the door Tex's in-Worker group turn calls):
 * counts only, never a number, id or check word.
 */
export function logStagingGroup(admitted, door = "gateway") {
  console.log(JSON.stringify({ event: "staging_gateway_group", door: door === "tex_mcp" ? "tex_mcp" : "gateway", outcome: admitted ? "admitted" : "refused" }));
}

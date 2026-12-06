/**
 * NAMED DEVELOPERS ON TEX'S STAGING WORKER (Billy's four conditions for Sayo, 2026-12-05; built off, and turned on
 * only once Sayo's own words are posted, never by an agent):
 *
 *  1. Only a named developer list: `TEX_STAGING_DEVELOPERS`, set by an admin in the gateway's settings (and the same
 *     value in the control plane's), as comma-separated `<user id> <personal workspace id>` entries.
 *  2. Staging gets only the access that developer already has: their own grant, resolved as on production, with
 *     nothing added. Through Tex's door it also may not share, send or delete (`stagingDeveloperRefusal`): a read
 *     passes, and a write passes only when it is one of the few that change the developer's own notes in place.
 *  3. Every write carries the `tex-staging` stamp and can be undone (`TexMcpStaging`, `tools/texStagingUndo.js`).
 *  4. One switch: the setting. Unset, empty or malformed, it names nobody and staging is the persona's alone.
 *
 * The persona (`stagingPersona.js`) is unchanged and needs none of this.
 */

import { toolIsWriting } from "../tools/registry.js";
import { toolError } from "../tools/results.js";
import { translateV2Params } from "../tools/v2/translate.js";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_DEVELOPERS = 20;

/** The named developers as `[{ userId, workspaceId }]`; any malformed entry makes the whole list nobody (fail closed). */
export function stagingDevelopersOf(env) {
  const raw = typeof env?.TEX_STAGING_DEVELOPERS === "string" ? env.TEX_STAGING_DEVELOPERS.trim() : "";
  if (raw === "") return [];
  const entries = raw.split(",").map((entry) => entry.trim().split(/\s+/));
  if (entries.length > MAX_DEVELOPERS) return [];
  const developers = [];
  for (const [userId, workspaceId, extra] of entries) {
    if (extra !== undefined || !ID.test(userId ?? "") || !ID.test(workspaceId ?? "")) return [];
    developers.push({ userId, workspaceId });
  }
  return developers;
}

/** Whether `session` acts as a named developer, in their own personal workspace (their grant's reach is their own). */
export function isStagingDeveloperSession(session, env) {
  if (session === null || typeof session !== "object") return false;
  return stagingDevelopersOf(env).some((dev) => session.actorUserId === dev.userId && session.workspaceId === dev.workspaceId);
}

/** Whether a texts session ask names a named developer's personal workspace. */
export function isStagingDeveloperWorkspace(workspaceId, env) {
  return typeof workspaceId === "string" && stagingDevelopersOf(env).some((dev) => dev.workspaceId === workspaceId);
}

/**
 * The writes a developer's staging turn may make: each changes the developer's own notes in place, stamped and undone
 * like any staging write. Everything else that writes is refused, an unknown name included, so a tool added later that
 * shares, sends or deletes is refused until it is named here.
 */
const DEVELOPER_WRITES = Object.freeze(new Set(["write_note", "remember", "save_context", "fill_dates"]));

/**
 * Tex's own actions a developer's staging turn may not make: each can reach past the developer's own notes (a group
 * chat's home, forwarding rules, the chat's controls, reviews). The rest keep Tex's own records and are stamped.
 */
const DEVELOPER_REFUSED_ACTIONS = Object.freeze(new Set(["tex_chat_home", "tex_forward_tools", "tex_control", "tex_review"]));

const REFUSED = "Not run: on Tex's staging, a developer's turn may not share, send or delete. Use production for that.";

/** The refusal for a developer's staging tool call, or null. `legacy` keeps the pre-v2 names, as the call does. */
export function stagingDeveloperRefusal(params, store, session, { legacy = false } = {}) {
  if (session?.stagingDeveloper !== true) return null;
  const { error, params: call } = legacy ? { params } : translateV2Params(params, store);
  const name = error ? params?.name : call?.name;
  if (typeof name === "string" && (!toolIsWriting(name) || DEVELOPER_WRITES.has(name))) return null;
  return toolError(REFUSED);
}

/** The refusal for a developer's staging Tex action, or null. */
export function stagingDeveloperActionRefusal(params, session) {
  if (session?.stagingDeveloper !== true) return null;
  return DEVELOPER_REFUSED_ACTIONS.has(params?.name) ? toolError(REFUSED) : null;
}

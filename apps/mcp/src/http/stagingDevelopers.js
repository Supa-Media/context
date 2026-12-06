/**
 * NAMED DEVELOPERS ON TEX'S STAGING WORKER (Billy's four conditions for Sayo, 2026-12-05; built off, and turned on
 * only once Sayo's own words are posted, never by an agent):
 *
 *  1. Only a named developer list: `TEX_STAGING_DEVELOPERS`, set by an admin in the gateway's settings (and the same
 *     value in the control plane's), as comma-separated `<user id> <personal workspace id>` entries.
 *  2. Staging gets only the access that developer already has: their own grant, resolved as on production, with
 *     nothing added, and only in the one workspace the list names (`isStagingDeveloperSession` checks the reach). Through Tex's door it also may not share, send or delete (`stagingDeveloperRefusal`): a read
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

/**
 * Whether `session` acts as a named developer in the one workspace the list names, **and reaches no other** — the
 * clause the persona check carries for the reason stated there (`stagingPersona.js`): a person later added to a
 * shared workspace stops passing rather than carrying staging into it. A staff member's own grant reaches every
 * context they are a live member of (`contextsFor` is `session.workspaces`, and Tex's door opens another context on
 * it), and the narrowing below does not bound that: a read passes, and so do the four writes, in whatever context
 * the call names.
 */
export function isStagingDeveloperSession(session, env) {
  if (session === null || typeof session !== "object") return false;
  const reached = Array.isArray(session.workspaces) ? session.workspaces : [];
  return stagingDevelopersOf(env).some(
    (dev) => session.actorUserId === dev.userId && session.workspaceId === dev.workspaceId && reached.every((entry) => entry?.workspaceId === dev.workspaceId),
  );
}

/**
 * A named developer's session narrowed to the one workspace the list names, before the door checks it. Every account
 * also reaches the pinned workspace (`@context-lc`, its own row), so refusing a session for reaching another refuses
 * every real one -- what #382 found for the persona, and the shape this mirrors (`stagingPersona.js`
 * `narrowedToPersona`). Dropping the other entries is what bounds the reach: `session.workspaces` is the only place
 * `sessionForContext` resolves a named context from, so a `context: "@other"` call then refuses.
 *
 * Narrowed in place, so the rest of the request reads the same narrowed session, and only for a session whose own
 * user and workspace a listed developer names; anyone else's is left for the check to refuse.
 */
export function narrowedToDeveloper(session, env) {
  if (session === null || typeof session !== "object" || !Array.isArray(session.workspaces)) return session;
  const named = stagingDevelopersOf(env).find((dev) => session.actorUserId === dev.userId && session.workspaceId === dev.workspaceId);
  if (named === undefined) return session;
  session.workspaces = session.workspaces.filter((entry) => entry?.workspaceId === named.workspaceId);
  return session;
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

/**
 * The only arguments a developer's `write_note` may carry: a plain save of their own note, whole, by section, by insert
 * or by edits, or an earlier version put back (Bug Basher's check, 2026-12-05). Any other key is refused, so a mail, a
 * site publish, an upload, a comment, a row change, a redaction, a visibility change or a share never runs, and a key
 * added to `write_note` later is refused until it is named here. A write whose arguments are bounded this way is in
 * `BOUNDED_WRITES`, because a tool's name is not the operation it performs.
 */
const PLAIN_SAVE_KEYS = Object.freeze(new Set(["path", "content", "expected_etag", "section", "insert", "edits", "replace", "restore", "summary"]));

/**
 * The only arguments a developer's `save_context` may carry: the archive itself, never its tier. `visibility` and
 * `confirm_team_publish` are the two keys refused on `write_note` above, and they do the same thing here -- file a
 * note every team-access connection on that workspace reads, which is the share this refusal names. By its v2name
 * (`write:save_session`) it is refused already; by its own name it was not.
 */
const PLAIN_ARCHIVE_KEYS = Object.freeze(new Set(["platform", "content", "history", "completeness", "title", "session_id", "context", "mailbox", "person_said"]));

/** Each write whose arguments are bounded, and the keys it may carry; a write absent here carries what it likes. */
const BOUNDED_WRITES = Object.freeze(new Map([
  ["write_note", { keys: PLAIN_SAVE_KEYS, needs: "path" }],
  ["save_context", { keys: PLAIN_ARCHIVE_KEYS, needs: null }],
]));

function withinKeys(args, { keys, needs }) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return false;
  if (needs !== null && typeof args[needs] !== "string") return false;
  return Object.keys(args).every((key) => keys.has(key));
}

/** The v2 write actions a developer's turn may make: a plain save and a remembered fact. */
const DEVELOPER_V2_WRITES = Object.freeze(new Set(["write:save", "write:remember"]));

const REFUSED = "Not run: on Tex's staging, a developer's turn may not share, send or delete. Use production for that.";

/** The refusal for a developer's staging tool call, or null. `legacy` keeps the pre-v2 names, as the call does. */
export function stagingDeveloperRefusal(params, store, session, { legacy = false } = {}) {
  if (session?.stagingDeveloper !== true) return null;
  const { error, params: call, v2 } = legacy ? { params } : translateV2Params(params, store);
  // A v2 write's action is checked too, so `write { action: "upload" }` or `manage { action: "website" }` never passes
  // as a save whatever its arguments translate to.
  if (v2 !== undefined && typeof call?.name === "string" && toolIsWriting(call.name) && !DEVELOPER_V2_WRITES.has(`${v2.tool}:${v2.action}`)) return toolError(REFUSED);
  const name = error ? params?.name : call?.name;
  if (typeof name !== "string") return toolError(REFUSED);
  if (!toolIsWriting(name)) return null;
  const bounded = BOUNDED_WRITES.get(name);
  if (bounded !== undefined) return withinKeys(call?.arguments ?? params?.arguments, bounded) ? null : toolError(REFUSED);
  if (DEVELOPER_WRITES.has(name)) return null;
  return toolError(REFUSED);
}

/** The refusal for a developer's staging Tex action, or null. */
export function stagingDeveloperActionRefusal(params, session) {
  if (session?.stagingDeveloper !== true) return null;
  return DEVELOPER_REFUSED_ACTIONS.has(params?.name) ? toolError(REFUSED) : null;
}

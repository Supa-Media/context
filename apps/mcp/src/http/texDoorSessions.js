/**
 * TEX'S DOOR REUSES ONE RESOLVED SESSION PER GRANT TOKEN, FOR AT MOST A MINUTE (decided by the owner
 * 2026-11-29: `docs/decisions/texting-assistant/tex-service.md`).
 *
 * A texted turn run in Tex's Worker reaches Context only over the `TexMcp` door (`texMcpDoor.js`), one request per tool
 * or action, and each request resolved its token again: a warm simple text made about twenty door calls before its
 * model, each a `/gateway/session` round trip the in-process `/agent` made once (`test/agentWarmBudgetWorker.test.mjs`).
 * This keeps the control plane's answer about a token, its session, in the gateway isolate for the door's next call
 * with the same token.
 *
 * **Only the session, never the binding.** A storage binding carries a decrypted credential, and a credential is
 * decrypted only in the gateway at request time (CLAUDE.md non-negotiable 1), so every request still opens its own
 * binding, from the workspace's object or the control plane, as before. What is kept of a session is only the fields
 * `normalizeSession` reads (`keptSession`): ids, roles, slugs, scopes, granted names, flags, display names and the
 * texter's identity. No token, no secret, no key. An answer with a field this file does not know is not kept at all: every
 * call then asks again. A kept session is always the whole answer, never part of one.
 *
 * `session.js` says no cross-request cache, and this is the one exception, kept as narrow as it can be:
 *
 * - **The door only.** `doorControlPlane` wraps the control plane `serveTexMcp` builds and nothing else does; `/mcp`,
 *   `/agent`, the app's routes and the sockets never see this cache. (`/mcp` keeps ten seconds in a copy of its own,
 *   `mcpSessions.js`, built with `createDoorSessions`; neither copy reads the other.)
 * - **Tex's own clients only** (`TEX_SETUP_CLIENTS`: texted, group, routine, check-in, dream and housekeeping grants,
 *   the grants whose turns run in the Worker). Any other token, the app's console grant included, is resolved on every
 *   call as before.
 * - **Keyed by the token's SHA-256, never the token.** A token's entry answers only that token.
 * - **Kept for min(60 s, the token's own expiry).** A revoked grant stops at the next miss, within a minute; a grant
 *   revoked through this gateway (`oauth/objectGrants.js` `revokeAnywhere`) is forgotten here at once.
 * - **Only answers are kept.** A refusal (`null`, a throw) is never kept.
 * - **Bounded**: the least recently used token goes past `DOOR_SESSION_MAX` entries.
 * - **Copies in, copies out.** Each request is handed its own copy, so nothing one request does reaches the next.
 *
 * What it does not change: every request still builds its session from the answer (`sessionFromPayload`, which checks
 * expiry again), still clamps scopes by role, and still has its binding checked against the session's workspace by the
 * control plane or the workspace's object, which also decide membership, on every request. `TEX_DOOR_SESSIONS=off`
 * resolves every call as before.
 */

import { sha256Hex } from "../controlPlane/client.js";
import { TEX_SETUP_CLIENTS } from "../session.js";

/** How long a kept session answers, at most. */
export const DOOR_SESSION_TTL_MS = 60 * 1000;
/** How many tokens are kept at once, the least recently used dropped first. */
export const DOOR_SESSION_MAX = 256;

/** A session's fields `normalizeSession` reads (`sessionPayload.js`), and of each covered workspace. Any other field: not kept. */
const SESSION_FIELDS = [
  "grantId", "clientId", "clientName", "clientDesktopShell", "actorUserId", "scopes", "workspaces", "defaultWorkspaceId", "expiresAt",
  "toolsListedAt", "flags", "helper", "seatRun", "texChatId", "texTaggerId", "texTaggerStaff", "texterIdentity", "texLivePersona", "texStagingChat", "texLabChat",
];
const WORKSPACE_FIELDS = ["workspaceId", "slug", "aliases", "role", "kind", "grantedNames", "setupOnly", "homeOnly", "chatHome", "askerOwn", "people", "readers", "roomRoles", "askerRole"];

/** Whether every field `from` holds is one of `names`; a field set to undefined is no field. */
const knows = (from, names) => Object.keys(from).every((name) => names.includes(name) || from[name] === undefined);

/** A deep copy, or null when the answer is not plain data (then it is not kept). */
function copyOf(value) {
  try {
    return structuredClone(value);
  } catch {
    return null;
  }
}

/** What is kept of a session payload: a copy of the whole of it, or null when it holds anything not listed above. */
export function keptSession(payload) {
  if (!Array.isArray(payload?.workspaces) || !knows(payload, SESSION_FIELDS)) return null;
  if (payload.workspaces.some((entry) => entry !== null && typeof entry === "object" && !knows(entry, WORKSPACE_FIELDS))) return null;
  return copyOf(payload);
}

/** Whose answers the door keeps: Tex's own clients, with a grant to forget them by. */
const texClient = (payload) => TEX_SETUP_CLIENTS.has(payload.clientId);

/**
 * One isolate's kept sessions. `now` is the clock (a test's fake), `ttlMs` and `max` the bounds, `admits` whose answers
 * may be kept (`/mcp`'s own copy, `mcpSessions.js`, admits every client for a shorter window).
 */
export function createDoorSessions({ now = () => Date.now(), ttlMs = DOOR_SESSION_TTL_MS, max = DOOR_SESSION_MAX, admits = texClient } = {}) {
  /** token hash → `{ until, grantId, payload }`, in least-recently-used order. */
  const entries = new Map();

  const live = (hash) => {
    const entry = entries.get(hash);
    if (entry === undefined) return null;
    if (now() >= entry.until) {
      entries.delete(hash);
      return null;
    }
    // Used: moved to the newest end.
    entries.delete(hash);
    entries.set(hash, entry);
    return entry;
  };

  return {
    /** The session payload for `token`, kept or resolved by `resolve()`; a refusal is passed on and never kept. */
    async session(token, resolve) {
      const hash = await sha256Hex(token);
      const kept = live(hash);
      if (kept !== null) return copyOf(kept.payload);
      const payload = await resolve();
      if (payload === null || typeof payload !== "object") return payload;
      if (!admits(payload) || typeof payload.grantId !== "string") return payload;
      const expires = typeof payload.expiresAt === "number" ? payload.expiresAt : Infinity;
      const until = Math.min(now() + ttlMs, expires);
      const copy = keptSession(payload);
      if (copy === null || until <= now()) return payload;
      entries.set(hash, { until, grantId: payload.grantId, payload: copy });
      while (entries.size > max) entries.delete(entries.keys().next().value);
      // The first answer goes back as it came: a store open held beside it (`store/openedHere.js`) is keyed on it.
      return payload;
    },

    /** Drop whatever is kept for this token. */
    async forgetToken(token) {
      if (typeof token !== "string" || token === "") return;
      entries.delete(await sha256Hex(token));
    },

    /** Drop every token kept for this grant. */
    forgetGrant(grantId) {
      if (typeof grantId !== "string" || grantId === "") return;
      for (const [hash, entry] of entries) if (entry.grantId === grantId) entries.delete(hash);
    },

    /** How many tokens are kept (tests). */
    get size() {
      return entries.size;
    },

    /** Whether anything is kept under this token hash (tests: the key is the hash, never the token). */
    holdsHash(hash) {
      return entries.has(hash);
    },

    /** What is kept under this token hash, as a copy (tests: what a kept session holds), or null. */
    keptFor(hash) {
      const entry = entries.get(hash);
      return entry === undefined ? null : copyOf(entry.payload);
    },
  };
}

/**
 * Each deployment env's kept sessions. The runtime hands one isolate's requests the same `env`, so this is the
 * isolate's one copy; a test world's own env gets its own, so two worlds that mint the same fake token never share.
 * An env that were new on every request would only ever miss, which resolves every call as before.
 */
const byEnv = new WeakMap();
/**
 * Every kept-sessions copy in this isolate, so a revoke forgets from all of them whichever `env` its route was handed
 * (a route may wrap the env it passes on). Weak: a test world's copy goes with its env.
 */
const everyCopy = new Set();

/** The kept sessions for `env` (the deployment's own, never a request's wrapper of it). */
export function doorSessionsFor(env) {
  if (env === null || typeof env !== "object") return createDoorSessions({ max: 0 });
  let sessions = byEnv.get(env);
  if (sessions === undefined) {
    sessions = createDoorSessions();
    byEnv.set(env, sessions);
    forgottenOnRevoke(sessions);
  }
  return sessions;
}

/** Register a kept-sessions copy so a revoke through this gateway forgets from it too (`/mcp`'s own, `mcpSessions.js`). */
export function forgottenOnRevoke(sessions) {
  everyCopy.add(new WeakRef(sessions));
}

/** Each copy still alive, the dead ones dropped. */
function liveCopies() {
  const copies = [];
  for (const ref of everyCopy) {
    const sessions = ref.deref();
    if (sessions === undefined) everyCopy.delete(ref);
    else copies.push(sessions);
  }
  return copies;
}

/** Forget a token at once, wherever this gateway revoked it (`oauth/objectGrants.js`). Never throws. */
export async function forgetDoorToken(token) {
  for (const sessions of liveCopies()) {
    try {
      await sessions.forgetToken(token);
    } catch {
      // A hash that cannot be taken holds nothing.
    }
  }
}

/** Forget every token of a grant this gateway revoked (`oauth/objectGrants.js`). */
export function forgetDoorGrant(grantId) {
  for (const sessions of liveCopies()) sessions.forgetGrant(grantId);
}

/**
 * The control plane `serveTexMcp` hands its request, answering `resolveSession` from `sessions` where it may; every
 * other method, `getStorageBinding` among them, is the control plane's own, asked every time. With
 * `TEX_DOOR_SESSIONS=off`, the control plane as is.
 */
export function doorControlPlane(controlPlane, env, sessions = doorSessionsFor(env)) {
  if (env?.TEX_DOOR_SESSIONS === "off" || controlPlane === null || typeof controlPlane !== "object") return controlPlane;
  const door = Object.create(controlPlane);
  door.resolveSession = (token, transport = null) =>
    typeof token === "string" && token !== "" ? sessions.session(token, () => controlPlane.resolveSession(token, transport)) : controlPlane.resolveSession(token, transport);
  return door;
}

/**
 * `/mcp` REUSES ONE RESOLVED SESSION PER TOKEN FOR AT MOST TEN SECONDS (Sayo, 2026-12-02, approved through Billy for the
 * Convex overage cut, on Architect's conditions: `docs/decisions/texting-assistant/tex-service.md`).
 *
 * An AI client's turn makes several `/mcp` requests in a few seconds (tools/list, then one request per tool call), and
 * each resolved its token with a `/gateway/session` round trip to the control plane, a Convex query every time. This
 * keeps that answer, the session, in the gateway isolate for the same token's next `/mcp` request within ten seconds.
 *
 * It is the door's cache (`texDoorSessions.js`) with a shorter window and every client admitted, in a copy of its own:
 *
 * - **Only the session, never the binding.** A binding carries a decrypted credential and is opened per request
 *   (CLAUDE.md non-negotiable 1); `getStorageBinding` and every other method are the control plane's own, asked every
 *   time. What is kept is the door's `keptSession`: a whole answer it knows every field of, or nothing.
 * - **Keyed by the token's SHA-256**, answers only that token. **Only answers are kept**; a refusal never is.
 * - **A fixed stale window: min(10 s, the token's own expiry).** A grant revoked in the app or removed from a
 *   workspace elsewhere is still taken as a session for at most ten seconds on an isolate that already held it. A
 *   binding the control plane opens is asked with the token every time, so it refuses a revoked grant at once; one a
 *   workspace object opens is decided by the object. A grant revoked through this gateway
 *   (`oauth/objectGrants.js` `revokeAnywhere`) is forgotten here at once.
 * - **Only header tokens the control plane resolves.** A workspace-object token (`parseToken` format `object`) is not
 *   a Convex call and is resolved as before; so is anything not sent in the `Authorization` header.
 * - **A copy of its own.** The door's kept sessions (a minute, Tex's clients only) are never read here, and this copy
 *   is never read by the door.
 * - **Counts only in logs.** `mcp_session_cache` logs hits and misses per isolate, never a token, hash or grant.
 *
 * `MCP_SESSIONS=off` resolves every request as before.
 */

import { parseToken } from "../workspaceStore/access.js";
import { createDoorSessions, forgottenOnRevoke } from "./texDoorSessions.js";

/** The fixed stale window: how long a kept `/mcp` session answers, at most. */
export const MCP_SESSION_TTL_MS = 10 * 1000;
/** How many tokens are kept at once, the least recently used dropped first. */
export const MCP_SESSION_MAX = 512;
/** A count line is logged every this many lookups, so the hit rate can be read without a line per request. */
const LOG_EVERY = 100;

const byEnv = new WeakMap();

/** `/mcp`'s kept sessions for `env` (the deployment's own); `now` only for a test's clock. */
export function mcpSessionsFor(env, { now } = {}) {
  if (env === null || typeof env !== "object") return createDoorSessions({ max: 0 });
  let sessions = byEnv.get(env);
  if (sessions === undefined) {
    sessions = createDoorSessions({ ttlMs: MCP_SESSION_TTL_MS, max: MCP_SESSION_MAX, admits: () => true, ...(now ? { now } : {}) });
    byEnv.set(env, sessions);
    forgottenOnRevoke(sessions);
  }
  return sessions;
}

/** Hit and miss counts for this isolate, logged as counts every `LOG_EVERY` lookups. */
const counts = { hits: 0, misses: 0 };
function count(hit) {
  if (hit) counts.hits += 1;
  else counts.misses += 1;
  if ((counts.hits + counts.misses) % LOG_EVERY === 0) {
    console.log(JSON.stringify({ event: "mcp_session_cache", hits: counts.hits, misses: counts.misses }));
  }
}

/** Whether this token, sent this way, may be answered from the kept sessions. */
function keepable(token, transport) {
  if (typeof token !== "string" || token === "") return false;
  if (transport !== null && transport?.kind !== "header") return false;
  return parseToken(token)?.format !== "object";
}

/**
 * The control plane `/mcp` resolves its session with, answering `resolveSession` from `sessions` where it may; every
 * other method, `getStorageBinding` among them, is the control plane's own. With `MCP_SESSIONS=off`, as is.
 */
export function mcpControlPlane(controlPlane, env, sessions = mcpSessionsFor(env)) {
  if (env?.MCP_SESSIONS === "off" || controlPlane === null || typeof controlPlane !== "object") return controlPlane;
  const kept = Object.create(controlPlane);
  kept.resolveSession = (token, transport = null) => {
    if (!keepable(token, transport)) return controlPlane.resolveSession(token, transport);
    let asked = false;
    return sessions
      .session(token, () => {
        asked = true;
        return controlPlane.resolveSession(token, transport);
      })
      .then((answer) => {
        count(!asked);
        if (!asked) keptToken = token;
        return answer;
      });
  };
  /** The token whose session this request took from the kept ones, or null when it asked (`recheckKeptSession`). */
  let keptToken = null;
  kept.takeKeptToken = () => {
    const token = keptToken;
    keptToken = null;
    return token;
  };
  kept.forgetKept = (token) => sessions.forgetToken(token).catch(() => {});
  // A `tools/list` records `toolsListedAt`, a field of the session `orient`'s tool news reads: the kept session is
  // forgotten when the write starts and again when it lands, so the next request asks for the new value.
  if (typeof controlPlane.reportToolsListed === "function") {
    kept.reportToolsListed = (token) => {
      const forget = () => sessions.forgetToken(token).catch(() => {});
      return forget().then(() => controlPlane.reportToolsListed(token)).finally(forget);
    };
  }
  return kept;
}


/**
 * When a request's storage could not be opened on a kept session, the session may be what changed: a grant revoked
 * elsewhere, or a control plane that is down or answering something else. The kept session is forgotten and the
 * token resolved again, and that refusal, if there is one, is the answer, exactly as a request that never kept
 * anything gets. Null when nothing was kept or the fresh session still resolves (the storage refusal stands).
 */
export async function recheckKeptSession(controlPlane, resolveAgain) {
  const token = typeof controlPlane?.takeKeptToken === "function" ? controlPlane.takeKeptToken() : null;
  if (token === null) return null;
  await controlPlane.forgetKept(token);
  const fresh = await resolveAgain();
  return fresh instanceof Response ? fresh : null;
}

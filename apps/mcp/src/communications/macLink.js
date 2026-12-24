/**
 * Asking the person's own Mac something while it is online
 * (docs/decisions/communications/messages-live.md): the route its socket
 * opens on, and the two calls the rest of the gateway makes.
 *
 * - `GET /messages/mac/socket`: the desktop app's one WebSocket, its
 *   connection's token in the `Authorization` header. Held by the person's
 *   workspace object (`workspaceStore/macSockets.js`).
 * - `askMac(store, { op, args, timeoutMs })` → `{ ok: true, value }` or
 *   `{ ok: false, code, message? }`; `offline` carries `lastSeenAt` when a Mac
 *   was ever here.
 * - `macState(store)` → `{ online, name, ops, lastSeenAt? }`, without asking the
 *   Mac.
 *
 * ## Who may
 *
 * Opening the socket: the owner of a **personal** workspace, on a grant with
 * both write and private, never an `@name` address and never a group chat's
 * session. Asking: only a store that carries `store.texts`, which the request
 * gets on the same terms (`textsCleared`). Neither the binding nor the
 * workspace id is on the store, so a tool cannot ask another person's Mac.
 *
 * **No tool takes an op's name from a model.** Each caller in the gateway
 * writes the op it asks as a constant: one of them sends texts, and it is
 * reachable only from the code that holds the person's yes.
 *
 * What is logged of an ask: its op, its code and how long it took. Never what
 * was asked or answered.
 */

import { createControlPlane } from "../controlPlane.js";
import { json } from "../http/responses.js";
import { resolvePresentedSession } from "../http/presentedToken.js";
import { forbiddenResponse, unauthorizedResponse } from "../oauth.js";
import { SCOPE_WRITE, SessionRefusal, hasScope } from "../session.js";
import { callTexStore } from "../texStore/wire.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { DEFAULT_ASK_MS, MAC_HEADER, MAC_OBJECT_PATH, MAC_OPS, MAC_SOCKET_MAX_MS, isMacOp } from "../workspaceStore/macSockets.js";
import { textsCleared } from "./messagesBackup.js";

export const MAC_SOCKET_PATH = "/messages/mac/socket";

/** Whether this session's app may be the person's Mac. Read from the session alone. */
export function mayBeTheMac(session, slug) {
  return !slug && textsCleared(session) && hasScope(session, SCOPE_WRITE);
}

export async function handleMacSocket(request, env, { slug, origin }, deps = {}) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("expected a websocket upgrade", { status: 426 });
  if (slug) return json({ error: "not_available" }, 404);
  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  let session;
  try {
    session = await resolvePresentedSession(request, { pathToken: null, path: MAC_SOCKET_PATH, slug: null, controlPlane });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) throw error;
    return error.status === 403 ? forbiddenResponse(origin, null, error) : unauthorizedResponse(origin, null, error);
  }
  if (!mayBeTheMac(session, slug)) return json({ error: "not_allowed" }, 403);
  const stub = workspaceStub(env, session.workspaceId);
  if (stub === null) return json({ error: "mac_unavailable" }, 501);
  const expiresAt = typeof session.expiresAt === "number" ? session.expiresAt : Infinity;
  const deadline = Math.min(expiresAt, Date.now() + MAC_SOCKET_MAX_MS);
  // The object trusts only this header, on a request built from nothing the client sent.
  return await stub.fetch(new Request(`https://workspace-store.internal${MAC_OBJECT_PATH}`, { headers: { Upgrade: "websocket", [MAC_HEADER]: JSON.stringify({ grantId: session.grantId, deadline }) } }));
}

const OFFLINE = Object.freeze({ online: false, name: null, ops: Object.freeze([]), macs: Object.freeze([]) });

/** The link for one request's workspace, kept on `store.texts.mac`: two functions, never the binding. */
export function macLinkFor(env, workspaceId) {
  const call = async (op, fields) => {
    const stub = workspaceStub(env, workspaceId);
    if (stub === null) return null;
    // The plain stub, sent once: an ask must never be repeated by a retry (`workspaceStore/restartRetry.js`).
    return await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ workspaceId, ...fields })))).json();
  };
  return Object.freeze({
    ask: (fields) => call(MAC_OPS.ASK, fields),
    state: () => call(MAC_OPS.STATE, {}),
  });
}

/**
 * Asks the person's Mac once. `offline`: it was never asked. `timeout`: it
 * took the ask and may have done it. Any other code is the Mac's own.
 *
 * @param {{texts?: {mac?: {ask: Function}}}} store
 * @param {{op: string, args?: object, timeoutMs?: number, device?: string}} ask
 */
export async function askMac(store, { op, args = {}, timeoutMs = DEFAULT_ASK_MS, device }) {
  if (!isMacOp(op)) throw new TypeError("an op is written in the gateway's code");
  const mac = store?.texts?.mac;
  if (!mac) return { ok: false, code: "not_allowed" };
  const started = Date.now();
  let answer;
  try {
    answer = (await mac.ask({ id: crypto.randomUUID(), op, args, timeoutMs, ...(device === undefined ? {} : { device }) })) ?? { ok: false, code: "offline" };
  } catch {
    // The object went away under the call, perhaps after the Mac took it: the honest answer is that we don't know.
    answer = { ok: false, code: "timeout" };
  }
  console.log(JSON.stringify({ event: "mac_ask", op, code: answer.ok ? "ok" : answer.code, ms: Date.now() - started }));
  return answer;
}

/** Whether the person's Mac is connected and what it offers. An object that cannot say counts as offline. */
export async function macState(store) {
  try {
    return (await store?.texts?.mac?.state()) ?? OFFLINE;
  } catch {
    return OFFLINE;
  }
}

/**
 * Opens one of the app's live sockets on the workspace's object, for a reader the gateway names (the live file tree,
 * `treeRoute.js`; Agent Mail, `mailSocketRoute.js`). One copy, because what it decides is who may listen:
 *
 * - The session comes from the ticket or token presented, and the **workspace** is the one it resolved to.
 * - Members only. A grant that reads by somebody else's rules (`readsByOtherRules`) is refused.
 * - The **reader** (scope, group names, account, deadline) is written into one header on a request built from nothing,
 *   so no header the client sent, its own copy of that one above all, reaches the object.
 * - A change the control plane has not pushed to the object yet (a share just taken back) marks the reader `behind`, and
 *   the object then serves it nothing: its rows are older than the answer the reader is owed. `objectBehind` is one
 *   indexed read there, as opening a binding to ask would decrypt a storage credential for one boolean. Anything but
 *   a clear "no" counts as behind.
 */

import { resolvePresentedSession } from "../http/presentedToken.js";
import { hasScope, SCOPE_READ, SessionRefusal } from "../session.js";
import { readsByOtherRules } from "./readerNames.js";
import { readsAsPerson } from "../store/heldNames.js";
import { createControlPlane } from "../controlPlane.js";
import { forbiddenResponse, unauthorizedResponse } from "../oauth.js";
import { json } from "../http/responses.js";
import { workspaceStub } from "../workspaceStore/api.js";

const MEMBER_ROLES = new Set(["owner", "editor", "member"]);

const upgradedResponse = (headers, webSocket) => new Response(null, { status: 101, headers, webSocket });

/**
 * @param {{path: string, objectPath: string, header: string, protocol: string, maxMs: number, unavailable: string, who?: (session: object) => object}} socket
 *   the socket's path here and on the object, the header its reader is named in, its subprotocol, the longest it stays
 *   open, and the error of a deployment without workspace objects. `who(session)` adds what else the object needs of the
 *   reader, from the session alone.
 * @param {{controlPlane?: object, upgraded?: Function}} [deps]  a test's own (Node's `Response` cannot hold a 101).
 */
export async function openReaderSocket(request, env, { slug, pathToken, origin }, socket, deps = {}) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
    return new Response("expected a websocket upgrade", { status: 426 });
  }
  if (!env.WORKSPACE_STORE) return json({ error: socket.unavailable }, 501);

  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  let session;
  try {
    session = await resolvePresentedSession(request, { pathToken, path: socket.path, slug, controlPlane, env });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) throw error;
    return error.status === 403 ? forbiddenResponse(origin, null, error) : unauthorizedResponse(origin, slug, error);
  }
  if (!hasScope(session, SCOPE_READ)) {
    return forbiddenResponse(origin, null, {
      description: `This connection does not hold the ${SCOPE_READ} scope.`,
      scope: [SCOPE_READ],
    });
  }
  if (!MEMBER_ROLES.has(session.role) || readsByOtherRules(session)) return json({ error: "forbidden" }, 403);

  const stub = workspaceStub(env, session.workspaceId);
  if (stub === null) return json({ error: socket.unavailable }, 501);
  let behind = true;
  try {
    behind = await controlPlane.objectBehind(session.workspaceId);
  } catch {
    behind = true;
  }
  const expiresAt = typeof session.expiresAt === "number" ? session.expiresAt : Infinity;
  const reader = {
    scope: session.scope,
    groups: [...(session.grantedGroups ?? [])],
    deadline: Math.min(expiresAt, Date.now() + socket.maxMs),
    ...(behind ? { behind: true } : {}),
    // Who is reading, for an object that decides access from its own members (`workspaceStore/members.js`).
    ...(typeof session.actorUserId === "string" ? { userId: session.actorUserId } : {}),
    // Reads as that person, so with what the object's rows give them as well (`store/heldNames.js`).
    ...(readsAsPerson(session) ? { asPerson: true } : {}),
    ...(socket.who?.(session) ?? {}),
  };
  const response = await stub.fetch(
    new Request(`https://workspace-store.internal${socket.objectPath}`, {
      headers: { Upgrade: "websocket", [socket.header]: JSON.stringify(reader) },
    }),
  );
  if (response.status !== 101) return response;
  // The 101 names the one subprotocol accepted, so the ticket offered beside it is never echoed.
  const headers = new Headers(response.headers);
  headers.set("Sec-WebSocket-Protocol", socket.protocol);
  return (deps.upgraded ?? upgradedResponse)(headers, response.webSocket);
}

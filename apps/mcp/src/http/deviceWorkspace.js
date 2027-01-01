/**
 * A workspace kept on its owner's Mac: hosting one there, moving one, and the way to its notes from anywhere else.
 *
 * The desktop connects with its OAuth grant, and only the desktop shell's own registered client may host or dial: any
 * owner grant can carry `context:write context:private`, so the scopes alone do not prove the caller is the Mac app.
 * Everybody who may open the notes asks through `/device-workspace/own` (`ownMac.js`), or the ordinary MCP tools.
 * No bearer, URL, command or answer is logged or stored on the object.
 */
import { createControlPlane } from "../controlPlane.js";
import { forbiddenResponse, unauthorizedResponse } from "../oauth.js";
import { SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE, sessionForContext, SessionRefusal } from "../session.js";
import { LEASE_MS, validId } from "../workspaceStore/deviceRelay.js";
import { macNameOf, OWN_COMMAND_BYTES } from "../workspaceStore/ownMac.js";
import { askOwnMac, forward, HostedOnMac, hostedOnMac, ownIdentity } from "./ownMac.js";
import { formFromApp } from "../tools/localWorkspace.js";
import { resolvePresentedSession } from "./presentedToken.js";
import { json } from "./responses.js";
import { approveMove, handleHostingMove, MOVE_BODY, SERVER, serverHash } from "./hostingMove.js";

const approve = "/device-workspace/approve";
const host = "/device-workspace/host";
const socket = "/device-workspace/socket";
const own = "/device-workspace/own";
const move = "/device-workspace/move";
export const DEVICE_PATHS = new Set([approve, host, move, socket, own]);

const reply = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });
const forbidden = () => reply({ error: "forbidden" }, 403);
const offline = () => reply({ error: "offline" }, 503);
const invalid = () => reply({ error: "invalid_request" }, 400);

export async function readBody(request, limit = 68 * 1024) {
  const stream = request.body?.getReader();
  if (!stream) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await stream.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch {
    return null;
  }
}

export async function handleDeviceWorkspace(request, env, { path, slug, origin }, deps = {}) {
  if (slug || !DEVICE_PATHS.has(path)) return reply({ error: "not_found" }, 404);
  if (request.method !== (path === socket ? "GET" : "POST")) return new Response(null, { status: 405 });
  if (path === socket && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
  let session, controlPlane;
  try {
    controlPlane = deps.controlPlane ?? createControlPlane(env);
    session = await resolvePresentedSession(request, { pathToken: null, path, slug: null, controlPlane, hosting: true });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) return offline();
    return error.status === 403 ? forbiddenResponse(origin, null, error) : unauthorizedResponse(origin, null, error, "");
  }
  const { actorUserId: actor, actorClientId: client, clientDesktopShell: desktopShell, grantScopes: scopes, grantId, expiresAt } = session;
  if (session.room || session.texChatId || session.helper || session.seatRun || !validId(actor)) return forbidden();
  // Dynamic desktop registrations have no fixed client id. Never trust the
  // self-declared application name. Reserved bot/job grants cannot host.
  if (path === socket || path === host || path === move) {
    // Hosting is the Mac app's capability, not a scope any owner-approved AI
    // client may borrow. `clientDesktopShell` is the control plane's verdict
    // on the registered client behind this grant: the desktop shell's software
    // id or name and only loopback redirects (`isDesktopShellClient`). Scopes
    // alone would admit every third-party client the owner granted write + private.
    if (!client?.startsWith("mcp_") || desktopShell !== true || !scopes.includes(SCOPE_WRITE) || !scopes.includes(SCOPE_PRIVATE)) return forbidden();
  } else if (!scopes.includes(SCOPE_READ) || client !== "context_console") return forbidden();
  const workspaces = session.workspaces.filter((w) => validId(w.workspaceId) && w.kind === "shared" && !w.setupOnly && !w.homeOnly && !w.people &&
    ["member", "editor", "owner"].includes(w.role));
  try {
    if (path === move) return await handleHostingMove(env, session, controlPlane, workspaces, await readBody(request, MOVE_BODY));
    if (path === approve || path === host) {
      const body = await readBody(request);
      if (!validId(body?.workspaceId) || typeof body.approval !== "string" || !/^[a-f0-9]{64}$/.test(body.approval)) return invalid();
      const row = workspaces.find((w) => w.workspaceId === body.workspaceId);
      if (!row || row.role !== "owner" || !scopes.includes(SCOPE_WRITE)) return forbidden();
      if (path === host && (typeof body.serverId !== "string" || !SERVER.test(body.serverId))) return invalid();
      if (path === approve && body.move !== undefined) {
        const answer = await approveMove(session, controlPlane, row.workspaceId, body);
        return answer === null ? forbidden() : answer.ok ? reply({ workspaceId: row.workspaceId }) : reply({ error: "move_refused", message: answer.message }, 409);
      }
      // Also check the workspace object. The control plane serializes the
      // final claim against cloud provisioning and verifies both principals.
      const check = await forward(env, { workspace: row.workspaceId, actor }, "unbound");
      if (!check.ok) return check.status === 409 ? reply({ error: "already_hosted" }, 409) : offline();
      const result = await controlPlane.layoutWorkspace(session.accessToken, row.workspaceId, {
        hosting: path === approve ? "approve" : "local", approval: body.approval,
        ...(path === host ? { serverId: body.serverId } : {}),
      });
      if (!result) return forbidden();
      if (result.ok !== true) return reply({ error: "hosting_unavailable" }, 409);
      if (result.workspaceId !== row.workspaceId || typeof result.slug !== "string" || typeof result.name !== "string") return offline();
      return reply({ workspaceId: row.workspaceId, name: result.name, slug: result.slug });
    }
    if (path === own) {
      // JSON may escape every character of a note, so the body may be larger than the command it carries.
      const body = await readBody(request, OWN_COMMAND_BYTES * 2 + 4096);
      if (!validId(body?.workspaceId)) return invalid();
      if (body.command?.op !== "form") return await askOwnMac(env, session, body.workspaceId, body.command);
      // Answering a form is several commands and the form tools' own rules, so the gateway does it as it does for an AI app.
      const row = hostedOnMac(session, body.workspaceId);
      if (row === null) return forbidden();
      const answer = await formFromApp(new HostedOnMac(env, session, sessionForContext(session, `@${row.slug}`)), body.command);
      return answer === null ? invalid() : reply({ result: answer });
    }
    const workspace = request.headers.get("x-workspace-id");
    const row = workspaces.find((w) => w.workspaceId === workspace);
    if (!row || row.role !== "owner" || !Number.isFinite(expiresAt)) return forbidden();
    const machine = request.headers.get("x-device-id");
    // Shares used to be dialled one reader at a time. A Mac app that still does is told no, and asks no more.
    if (request.headers.get("x-device-access") !== "own") return forbidden();
    // The Mac was told yes a moment before this sign-in's list of workspaces was (`personRows.js` reach): a 403 has
    // it rest five minutes, so it is told to try again.
    if (row.hosting !== "local") return offline();
    const identity = ownIdentity(session, workspace);
    const share = request.headers.get("x-share-id");
    if (identity === null) return forbidden();
    if (![machine, share].every(validId)) return invalid();
    // Which copy this Mac holds. One that says so also answers for the people a workspace is shared with.
    const copy = request.headers.get("x-device-server");
    const server = copy !== null && SERVER.test(copy) ? { server: await serverHash(copy) } : {};
    return await forward(env, { ...identity, machine, share, ...server, grantId, deadline: Math.min(Date.now() + LEASE_MS, expiresAt), name: macNameOf(request.headers.get("x-device-name")) }, "socket");
  } catch {
    return offline();
  }
}

/**
 * A device workspace is an opt-in live session from a Mac. The existing shared
 * workspace provides the membership boundary only. It keeps no device notes.
 * The desktop connects with its OAuth grant, and only the desktop shell's own
 * registered client may list the audience or dial a host socket: any owner
 * grant can carry `context:write context:private`, so the scopes alone do not
 * prove the caller is the Mac app that holds local consent. A named reader can
 * also use MCP when explicitly allowed.
 * The owner's own devices use `/device-workspace/own`, over a connection the Mac
 * dials for the owner alone (`ownMac.js`).
 * No bearer, URL, command or answer is logged or stored on the object.
 */
import { serveDeviceMcp } from "../mcp/device.js";
import { createControlPlane } from "../controlPlane.js";
import { forbiddenResponse, unauthorizedResponse } from "../oauth.js";
import { SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE, SessionRefusal } from "../session.js";
import { LEASE_MS, validId, validCommand } from "../workspaceStore/deviceRelay.js";
import { macNameOf, OWN_COMMAND_BYTES } from "../workspaceStore/ownMac.js";
import { askOwnMac, forward, ownIdentity } from "./ownMac.js";
import { resolvePresentedSession } from "./presentedToken.js";
import { json } from "./responses.js";
import { approveMove, handleHostingMove, MOVE_BODY } from "./hostingMove.js";

const approve = "/device-workspace/approve";
const host = "/device-workspace/host";
const socket = "/device-workspace/socket";
const audience = "/device-workspace/audience";
const list = "/device-workspace/list";
const read = "/device-workspace/read";
const write = "/device-workspace/write";
const own = "/device-workspace/own";
const move = "/device-workspace/move";
const mcp = "/mcp/device";
export const DEVICE_PATHS = new Set([approve, host, move, socket, audience, list, read, write, own, mcp]);

const reply = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });
const forbidden = () => reply({ error: "forbidden" }, 403);
const offline = () => reply({ error: "offline" }, 503);
const invalid = () => reply({ error: "invalid_request" }, 400);
function membershipClock(value) {
  const stamp = Number(value);
  return Number.isSafeInteger(stamp) && stamp >= 0 && String(stamp) === value ? stamp : null;
}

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

async function choices(env, workspaces, actor, grantId) {
  const owners = workspaces.filter((w) => w.role === "owner");
  const found = [];
  // Keep the number of calls in flight within the Worker's connection limit.
  for (let index = 0; index < owners.length; index += 5) {
    const batch = await Promise.all(owners.slice(index, index + 5).map(async ({ workspaceId }) => {
      const answer = await forward(env, { workspace: workspaceId, actor, grantId }, "audience");
      if (answer.status === 403) return null;
      if (!answer.ok) throw new Error("unavailable");
      return await answer.json();
    }));
    found.push(...batch.filter(Boolean));
  }
  return reply({ workspaces: found });
}

export async function handleDeviceWorkspace(request, env, { path, slug, origin }, deps = {}) {
  if (slug || !DEVICE_PATHS.has(path)) return reply({ error: "not_found" }, 404);
  const hosting = path === socket || path === audience;
  if (request.method !== (hosting ? "GET" : "POST")) return new Response(null, { status: 405 });
  if (path === socket && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
  let session, controlPlane;
  try {
    controlPlane = deps.controlPlane ?? createControlPlane(env);
    session = await resolvePresentedSession(request, { pathToken: null, path, slug: null, controlPlane });
  } catch (error) {
    if (!(error instanceof SessionRefusal)) return offline();
    return error.status === 403 ? forbiddenResponse(origin, null, error) : unauthorizedResponse(origin, null, error, path === mcp ? "/device" : "");
  }
  const { actorUserId: actor, actorClientId: client, clientDesktopShell: desktopShell, grantScopes: scopes, grantId, expiresAt } = session;
  if (session.room || session.texChatId || session.helper || session.seatRun || !validId(actor)) return forbidden();
  // Dynamic desktop registrations have no fixed client id. Never trust the
  // self-declared application name. Reserved bot/job grants cannot host.
  if (hosting || path === host || path === move) {
    // Hosting is the Mac app's capability, not a scope any owner-approved AI
    // client may borrow. `clientDesktopShell` is the control plane's verdict
    // on the registered client behind this grant: the desktop shell's software
    // id or name and only loopback redirects (`isDesktopShellClient`). Scopes
    // alone would admit every third-party client the owner granted write + private.
    if (!client?.startsWith("mcp_") || desktopShell !== true || !scopes.includes(SCOPE_WRITE) || !scopes.includes(SCOPE_PRIVATE)) return forbidden();
  } else if (!scopes.includes(SCOPE_READ) || (path === mcp ? !client?.startsWith("mcp_") : client !== "context_console")) return forbidden();
  const workspaces = session.workspaces.filter((w) => validId(w.workspaceId) && w.kind === "shared" && !w.setupOnly && !w.homeOnly && !w.people &&
    ["member", "editor", "owner"].includes(w.role));
  const writable = (row) => scopes.includes(SCOPE_WRITE) && ["owner", "editor"].includes(row.role);
  // Both transports use exactly the same audience, scope clamp and command validators.
  const access = async (operation, body) => {
    if (!validId(body?.workspaceId)) return invalid();
    const row = workspaces.find((w) => w.workspaceId === body.workspaceId);
    if (!row) return forbidden();
    const identity = { workspace: row.workspaceId, actor, viaMcp: path === mcp, canWrite: writable(row) };
    if (operation === "list") return await forward(env, identity, "list");
    if (operation === "write" && !identity.canWrite) return forbidden();
    if (!validId(body.shareId) || !validCommand(body.command, operation)) return invalid();
    return await forward(env, identity, operation, { share: body.shareId, command: body.command });
  };
  try {
    if (path === move) return await handleHostingMove(env, session, controlPlane, workspaces, await readBody(request, MOVE_BODY));
    if (path === approve || path === host) {
      const body = await readBody(request);
      if (!validId(body?.workspaceId) || typeof body.approval !== "string" || !/^[a-f0-9]{64}$/.test(body.approval)) return invalid();
      const row = workspaces.find((w) => w.workspaceId === body.workspaceId);
      if (!row || row.role !== "owner" || !scopes.includes(SCOPE_WRITE)) return forbidden();
      if (path === host && (typeof body.serverId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(body.serverId))) return invalid();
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
    if (path === audience) return await choices(env, workspaces, actor, grantId);
    if (path === mcp) return await serveDeviceMcp(request, session, workspaces, writable, access);
    if (path === own) {
      // JSON may escape every character of a note, so the body may be larger than the command it carries.
      const body = await readBody(request, OWN_COMMAND_BYTES * 2 + 4096);
      return validId(body?.workspaceId) ? await askOwnMac(env, session, body.workspaceId, body.command) : invalid();
    }
    if (!hosting) return await access(path === list ? "list" : path === write ? "write" : "read", await readBody(request));
    const workspace = request.headers.get("x-workspace-id");
    const row = workspaces.find((w) => w.workspaceId === workspace);
    if (!row || row.role !== "owner" || !Number.isFinite(expiresAt)) return forbidden();
    const machine = request.headers.get("x-device-id");
    if (request.headers.get("x-device-access") === "own") {
      const identity = ownIdentity(session, workspace);
      const share = request.headers.get("x-share-id");
      if (identity === null) return forbidden();
      if (![machine, share].every(validId)) return invalid();
      return await forward(env, { ...identity, machine, share, grantId, deadline: Math.min(Date.now() + LEASE_MS, expiresAt), name: macNameOf(request.headers.get("x-device-name")) }, "socket");
    }
    const reader = request.headers.get("x-reader-id");
    const share = request.headers.get("x-share-id");
    if (![machine, reader, share].every(validId) || actor === reader) return invalid();
    const ownerAt = membershipClock(request.headers.get("x-device-owner-at"));
    const readerAt = membershipClock(request.headers.get("x-device-reader-at"));
    if (ownerAt === null || readerAt === null) return forbidden();
    const deadline = Math.min(Date.now() + LEASE_MS, expiresAt);
    const editable = request.headers.get("x-device-access") === "edit";
    const allowMcp = request.headers.get("x-device-mcp") === "allow";
    return await forward(env, { workspace, actor, reader, machine, share, deadline, grantId, ownerAt, readerAt, editable, mcp: allowMcp }, "socket");
  } catch {
    return offline();
  }
}

/**
 * One outbound socket per shared device workspace and invited reader.
 * Attachments hold routing and authorization facts only. An answer lives
 * in memory until the corresponding HTTP call completes or times out.
 * This is separate from machine jobs and the personal Messages socket.
 *
 * An owner's own connection (`own`) is the same socket under other rules: it reaches the whole workspace, it answers
 * only the account that dialled it, and it is authorized by the gateway's session alone (`ownMac.js`).
 */
import { ACCESS_HOMES, ACCESS_OPS } from "./access.js";
import { json } from "../http/responses.js";
import { changesNotes, macNames, macTooLarge, macUncertain, OWN_STALE_MS, OWN_TIMEOUT_MS, ownTooLarge, validOwnCommand } from "./ownMac.js";

export const DEVICE_PATH = "/device-workspace";
export const DEVICE_HEADER = "x-device-route";
export const LEASE_MS = 15 * 60_000;
const MAX_SOCKETS = 16;
const MAX_WAITING = 16;
const STALE_MS = 90_000;
const TAG = "device-workspace";
const encoder = new TextEncoder();
const size = (text) => encoder.encode(text).length;

export const validId = (value) => typeof value === "string" && /^[a-z0-9_-]{1,64}$/i.test(value);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validClock = (value) => Number.isSafeInteger(value) && value >= 0;
const nodeId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;
export function validCommand(command, operation = "read") {
  if (!record(command) || size(JSON.stringify(command)) > 65536) return false;
  const { op, expected, id, name, markdown, parent, kind } = command;
  const only = (...keys) => Object.keys(command).every((key) => key === "op" || keys.includes(key));
  if (operation === "read") {
    if (op === "list") return only("parent") && (parent === undefined || nodeId(parent));
    if (op === "read") return only("id") && nodeId(id);
    return op === "query" && only("text") && typeof command.text === "string" && command.text.trim().length > 0;
  }
  if (operation !== "write") return false;
  const destination = nodeId(parent) && typeof name === "string" && name.length > 0;
  if (op === "create") return only("parent", "name", "kind", "markdown") && destination &&
    ((kind === "note" && (markdown === undefined || typeof markdown === "string")) || (kind === "folder" && markdown === undefined));
  if (!nodeId(id) || !Number.isSafeInteger(expected) || expected < 1) return false;
  if (op === "save") return only("id", "expected", "markdown") && typeof markdown === "string";
  if (op === "move") return only("id", "expected", "name", "parent") && destination;
  return op === "delete" && only("id", "expected");
}
const result = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });
const refused = () => result({ error: "forbidden" }, 403);
const invalid = () => result({ error: "invalid_request" }, 400);
const offline = () => result({ error: "offline" }, 503);

function facts(socket) {
  try {
    const held = socket.deserializeAttachment();
    return held?.tag === TAG ? held : null;
  } catch {
    return null;
  }
}

export function deviceRelay(state, store, profilesFor, deps = {}) {
  const now = deps.now ?? (() => Date.now());
  const waiting = new Map();
  const open = () => state.getWebSockets(TAG).filter((ws) => ws.readyState === 1);
  const { members } = store;
  const names = macNames(state.storage);
  const shared = () => members.home() === ACCESS_HOMES.OBJECT && members.getMeta("identity")?.kind === "shared";
  const owner = (id) => shared() && members.member(id)?.role === "owner";

  const editor = (id) => ["editor", "owner"].includes(members.member(id)?.role);

  function closed(ws) {
    for (const pending of waiting.values()) if (pending.ws === ws) pending.finish(offline());
  }

  function close(ws, code = 4403) {
    closed(ws);
    try {
      ws.serializeAttachment({ ...facts(ws), retired: true });
    } catch {
      // A closed socket no longer accepts attachments.
    }
    try {
      ws.close(code, code === 4410 ? "renew" : "ended");
    } catch {
      // Already disconnected.
    }
    return false;
  }

  // Member clocks also invalidate a share if someone leaves and rejoins.
  function current(ws) {
    const held = facts(ws);
    if (!held || held.retired || ws.readyState !== 1) return false;
    if (held.deadline <= now()) return close(ws, 4410);
    if (now() - held.seen > STALE_MS) return close(ws, 4410);
    // The gateway decided this account owns the workspace, on the dial and again on every request.
    if (held.own === true) return now() - held.seen <= OWN_STALE_MS || close(ws, 4410);
    const invited = members.member(held.reader);
    if (!invited || (held.editable && !editor(held.reader)) || !owner(held.actor) || members.member(held.actor)?.at !== held.ownerAt || invited.at !== held.readerAt) return close(ws);
    return true;
  }

  // The Mac's OAuth grant is owned by a different object. A grant that this
  // object cannot positively verify must neither appear nor serve a read.
  async function liveGrant({ actor, grantId, own, person }) {
    const personId = own === true ? person : members.member(actor)?.personalWorkspaceId;
    if (!personId || !grantId) return false;
    const home = store.reach(personId);
    const answer = await home?.call(ACCESS_OPS.CONNECTIONS_ENDED, { personalWorkspaceId: personId, grantIds: [grantId] });
    return answer?.all === true && answer.live?.includes(grantId) === true;
  }

  async function allowed(ws) {
    if (!current(ws)) return false;
    if (!(await liveGrant(facts(ws)))) return close(ws);
    return current(ws);
  }

  /** Take the owner's own Mac: one per account, the newest one. */
  async function acceptOwn(route) {
    const { workspace, actor, person, machine, share, grantId, deadline, name } = route;
    if (![machine, share, person].every(validId) || !Number.isFinite(deadline)) return invalid();
    if (!(await liveGrant(route)) || deadline <= now()) return refused();
    for (const ws of open()) {
      const held = facts(ws);
      if (held.own === true && held.actor === actor) close(ws);
    }
    if (open().length >= MAX_SOCKETS) return result({ error: "busy" }, 429);
    if (typeof name === "string") await names.keep(actor, name);
    return joined({ own: true, tag: TAG, workspace, actor, reader: actor, person, machine, share, grantId, deadline: Math.min(deadline, now() + LEASE_MS), seen: now() },
      { type: "ready", share, own: true });
  }

  /** One command from the owner to their own Mac. */
  async function askOwn(route, command) {
    if (!validOwnCommand(command)) return invalid();
    if (ownTooLarge(command)) return macTooLarge();
    const ws = open().find((held) => facts(held).own === true && facts(held).reader === route.actor && current(held));
    if (!ws || !(await allowed(ws))) return await names.asleep(route.actor);
    if (waiting.size >= MAX_WAITING) return result({ error: "busy" }, 429);
    const response = await ask(ws, facts(ws), command, "own", deps.timeoutMs ?? OWN_TIMEOUT_MS);
    // Sent, and nothing came back: a read can be asked again, a change may have landed.
    if (response.status === 503) {
      // Asleep with its socket still open. Later calls are told at once, and the Mac dials again when it wakes.
      close(ws, 4410);
      return changesNotes(command) ? macUncertain() : await names.asleep(route.actor);
    }
    if (await allowed(ws)) return response;
    return changesNotes(command) ? macUncertain() : await names.asleep(route.actor);
  }

  async function accept(route) {
    const { actor, reader, machine, share, grantId, deadline, ownerAt, readerAt } = route;
    if (![reader, machine, share].every(validId) || actor === reader || !Number.isFinite(deadline)) return invalid();
    if (!owner(actor) || !members.member(reader) || !(await liveGrant(route))) return refused();
    const editable = route.editable === true;
    const mcp = route.mcp === true;
    if (editable && !editor(reader)) return refused();
    // Check the original selection after the grant lookup and before replacing
    // any live socket. A reconnect cannot adopt a new membership silently.
    if (!owner(actor) || !validClock(ownerAt) || !validClock(readerAt) || deadline <= now() ||
        members.member(actor)?.at !== ownerAt || members.member(reader)?.at !== readerAt) return refused();
    for (const ws of open()) {
      if (!current(ws)) continue;
      const held = facts(ws);
      if (held.own === true || held.share !== share) continue;
      if (actor !== held.actor || machine !== held.machine) return refused();
      close(ws);
    }
    if (open().length >= MAX_SOCKETS) return result({ error: "busy" }, 429);
    return joined({
      editable, mcp, tag: TAG, workspace: route.workspace, actor, reader, machine, share, grantId,
      ownerAt, readerAt, deadline: Math.min(deadline, now() + LEASE_MS), seen: now(),
    }, { type: "ready", share, editable, mcp });
  }

  function joined(held, ready) {
    const pair = deps.pair?.() ?? new WebSocketPair();
    const server = pair[1];
    state.acceptWebSocket(server, [TAG]);
    server.serializeAttachment(held);
    server.send(JSON.stringify(ready));
    return deps.upgraded?.(pair[0]) ?? new Response(null, { status: 101, webSocket: pair[0] });
  }

  async function audience({ workspace, actor, grantId }) {
    if (!owner(actor) || !(await liveGrant({ actor, grantId })) || !owner(actor)) return refused();
    const { rows } = members.list("members", { limit: 200 });
    const people = rows.filter((row) => row.userId !== actor).map(({ userId, personalWorkspaceId }) => ({ userId, personalWorkspaceId }));
    const profiles = await profilesFor(people);
    const ownerAt = members.member(actor)?.at;
    if (!owner(actor) || !validClock(ownerAt)) return refused();
    const readers = [];
    for (const { userId } of people) {
      const handle = profiles.get(userId)?.handle;
      const readerAt = members.member(userId)?.at;
      if (!handle || !validClock(readerAt)) continue;
      readers.push({ id: userId, readerAt, editable: editor(userId), name: "@" + handle.replace(/^@/, "") });
    }
    return result({ id: workspace, ownerAt, name: "@" + members.getMeta("identity").slug, readers });
  }

  function ask(ws, held, command, type, timeoutMs = deps.timeoutMs ?? 20_000) {
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(offline()), timeoutMs);
      function finish(reply) {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(reply);
      }
      waiting.set(id, { ws, finish });
      try {
        ws.send(JSON.stringify({ type, id, actor: held.reader, machine: held.machine, workspace: held.workspace, share: held.share, command }));
      } catch {
        finish(offline());
      }
    });
  }

  async function fetch(request) {
    const route = JSON.parse(request.headers.get(DEVICE_HEADER) ?? "null");
    if (!validId(route?.workspace) || !validId(route.actor)) return refused();
    if (route.operation === "unbound" && request.method === "POST") {
      const pinned = store.rows.workspaceId();
      if (pinned !== null && pinned !== route.workspace) return refused();
      if (store.rows.home() !== "bucket" || store.rows.list({ limit: 1 }).rows.length !== 0) {
        return result({ error: "already_hosted" }, 409);
      }
      return result({ ok: true });
    }
    if (route.own === true) {
      // An object nothing was ever kept in names no workspace yet. One that does must be this one.
      const pinned = store.rows.workspaceId();
      if (pinned !== null && pinned !== route.workspace) return refused();
      if (route.operation === "socket" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") return await acceptOwn(route);
      return route.operation === "own" && request.method === "POST" ? await askOwn(route, (await request.json()).command) : invalid();
    }
    if (route.workspace !== store.rows.workspaceId()) return refused();
    if (route.operation === "socket" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") return await accept(route);
    if (request.method !== "POST") return invalid();
    if (route.operation === "audience") return await audience(route);
    if (!shared() || !members.member(route.actor)) return refused();
    const writable = (ws) => route.canWrite === true && facts(ws).editable === true && editor(route.actor);
    const invited = open().filter((ws) => current(ws) && facts(ws).own !== true && facts(ws).reader === route.actor && (!route.viaMcp || facts(ws).mcp === true));
    if (route.operation === "list") {
      const ready = await Promise.all(invited.map(async (ws) => await allowed(ws) ? ws : null));
      const shares = ready.filter((ws) => ws && current(ws)).map((ws) => ({ shareId: facts(ws).share, deviceId: facts(ws).machine, editable: writable(ws) }));
      return result({ ok: true, shares });
    }
    if (!["read", "write"].includes(route.operation)) return invalid();
    const { share, command } = await request.json();
    if (!validId(share) || !validCommand(command, route.operation)) return invalid();
    const ws = invited.find((ws) => facts(ws)?.share === share);
    if (!ws || !(await allowed(ws))) return offline();
    if (route.operation === "write" && !writable(ws)) return refused();
    if (waiting.size >= MAX_WAITING) return result({ error: "busy" }, 429);
    const response = await ask(ws, facts(ws), command, route.operation);
    return (await allowed(ws)) ? response : offline();
  }

  function message(ws, raw) {
    if (!current(ws)) return;
    // The object auto-answers Messages pings without updating this lease.
    if (raw === "device:ping") {
      ws.serializeAttachment({ ...facts(ws), seen: now() });
      ws.send("device:pong");
      return;
    }
    if (typeof raw !== "string" || size(raw) > 4 * 1024 * 1024 + 1024) return close(ws, 1008);
    let answer;
    try {
      answer = JSON.parse(raw);
    } catch {
      return close(ws, 1008);
    }
    if (answer?.type !== "result" || !validId(answer.id)) return close(ws, 1008);
    const pending = waiting.get(answer.id);
    if (!pending || pending.ws !== ws) return;
    if (answer.status === 200 && record(answer.data) && Object.hasOwn(answer.data, "result")) {
      pending.finish(result({ result: answer.data.result }));
    } else if (answer.status === 403) pending.finish(refused());
    else if (answer.status === 404) pending.finish(result({ error: "not_found" }, 404));
    else if (answer.status === 409) pending.finish(result({ error: "conflict" }, 409));
    else if (answer.status === 413) pending.finish(result({ error: "too_large" }, 413));
    else if (answer.status === 400) pending.finish(invalid());
    // The owner is told their Mac is on and could not do it. A reader learns nothing about it.
    else pending.finish(facts(ws).own === true ? result({ error: "mac_failed" }, 502) : offline());
  }
  return { fetch, owns: (ws) => facts(ws) !== null, message, closed };
}

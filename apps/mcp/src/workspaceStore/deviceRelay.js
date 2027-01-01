/**
 * The socket a workspace kept on a Mac is reached over: one outbound connection from each owner's Mac, taken here and
 * asked one command at a time. An owner's own command goes to their own Mac as it is (`ownMac.js`). Anybody else's goes
 * with what they may open, decided here for that request (`macPeople.js`), to the Mac that holds the notes.
 *
 * Attachments hold routing and authorization facts only. An answer lives in memory until the HTTP call it belongs to
 * completes or times out. This is separate from machine jobs and the personal Messages socket.
 */
import { ACCESS_HOMES, ACCESS_OPS } from "./access.js";
import { json } from "../http/responses.js";
import { changesNotes, macBusy, macNames, macOld, macTooLarge, macUncertain, OWN_STALE_MS, OWN_TIMEOUT_MS, ownTooLarge, PERSON_RULES_BYTES, personAsleep, TOGETHER_BYTES, validOwnCommand, validPersonCommand, validTogetherCommand } from "./ownMac.js";
import { macChange, macLive } from "./macLive.js";
import { macPeople } from "./macPeople.js";

export const DEVICE_PATH = "/device-workspace";
export const DEVICE_HEADER = "x-device-route";
export const LEASE_MS = 15 * 60_000;
const MAX_SOCKETS = 16;
const MAX_WAITING = 16;
const TAG = "device-workspace";
const encoder = new TextEncoder();
const size = (text) => encoder.encode(text).length;

export const validId = (value) => typeof value === "string" && /^[a-z0-9_-]{1,64}$/i.test(value);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const result = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });
const refused = () => result({ error: "forbidden" }, 403);
const invalid = () => result({ error: "invalid_request" }, 400);
const busy = () => result({ error: "busy" }, 429);

function facts(socket) {
  try {
    const held = socket.deserializeAttachment();
    // One from before a Mac answered for everybody was dialled for one reader, and is nobody's now.
    return held?.tag === TAG && held.own === true ? held : null;
  } catch {
    return null;
  }
}

export function deviceRelay(state, store, deps = {}) {
  const now = deps.now ?? (() => Date.now());
  const waiting = new Map();
  const open = () => state.getWebSockets(TAG).filter((ws) => ws.readyState === 1);
  const { members } = store;
  const names = macNames(state.storage);
  const people = macPeople(state.storage?.sql, store);
  const live = macLive(state, store, deps);

  function closed(ws) {
    for (const pending of waiting.values()) if (pending.ws === ws) pending.finish(null);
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

  /** The gateway decided this account owns the workspace, on the dial and again on every request. */
  function current(ws) {
    const held = facts(ws);
    if (!held || held.retired || ws.readyState !== 1) return false;
    return (held.deadline > now() && now() - held.seen <= OWN_STALE_MS) || close(ws, 4410);
  }

  // The Mac's OAuth grant is kept by its person's own object. One this object cannot positively verify serves nothing.
  async function liveGrant({ grantId, person }) {
    if (!person || !grantId) return false;
    const answer = await store.reach(person)?.call(ACCESS_OPS.CONNECTIONS_ENDED, { personalWorkspaceId: person, grantIds: [grantId] });
    return answer?.all === true && answer.live?.includes(grantId) === true;
  }

  async function allowed(ws) {
    if (!current(ws)) return false;
    if (!(await liveGrant(facts(ws)))) return close(ws);
    return current(ws);
  }

  /** Take an owner's Mac: one per account, the newest one. */
  async function accept(route) {
    const { workspace, actor, person, machine, share, server, grantId, deadline, name } = route;
    if (![machine, share, person].every(validId) || !Number.isFinite(deadline)) return invalid();
    if (!(await liveGrant(route)) || deadline <= now()) return refused();
    for (const ws of open()) if (facts(ws).actor === actor) close(ws);
    if (open().length >= MAX_SOCKETS) return busy();
    if (typeof name === "string") await names.keep(actor, name);
    return joined({ own: true, tag: TAG, workspace, actor, person, machine, share, grantId, ...(typeof server === "string" ? { server } : {}), deadline: Math.min(deadline, now() + LEASE_MS), seen: now() },
      { type: "ready", share, own: true });
  }

  const ownMac = (actor) => open().find((ws) => facts(ws).actor === actor && current(ws));

  /** `together`: the gateway made this one itself, for a note people type in together. */
  function refusal(command, together, valid) {
    if (!(together ? validTogetherCommand : valid)(command)) return invalid();
    return ownTooLarge(command, command.op === "together_save" ? TOGETHER_BYTES : undefined) ? macTooLarge() : null;
  }

  /** One command from an owner to their own Mac. */
  async function askOwn(route, command, together) {
    const wrong = refusal(command, together, validOwnCommand);
    if (wrong !== null) return wrong;
    const ws = ownMac(route.actor);
    if (!ws || !(await allowed(ws))) return await names.asleep(route.actor);
    if (waiting.size >= MAX_WAITING) return busy();
    const response = await ask(ws, { type: "own", command });
    // Sent, and nothing came back: a read can be asked again, a change may have landed.
    if (response === null || !(await allowed(ws))) return changesNotes(command) ? macUncertain() : await names.asleep(route.actor);
    return response;
  }

  /** The Mac that holds the notes: still its owner's, and the one the notes were moved to. */
  function theMac() {
    const mark = store.hosting?.get() ?? null;
    // Notes that are live here are nobody's to read from a copy on a Mac.
    if (mark === null ? store.rows.list({ limit: 1 }).rows.length > 0 : mark.place !== "mac") return { ws: null };
    const here = members.home() === ACCESS_HOMES.OBJECT;
    const live = open().filter((ws) => current(ws) && (!here || members.member(facts(ws).actor)?.role === "owner"));
    const known = live.filter((ws) => facts(ws).server !== undefined && (mark === null || facts(ws).server === mark.server));
    // Nothing here says which of two copies is the workspace one was born with, so neither is it.
    if (new Set(known.map((ws) => facts(ws).server)).size > 1) return { ws: null };
    return { ws: known[0] ?? null, old: known.length === 0 && live.some((ws) => facts(ws).server === undefined) };
  }

  /** One command from anybody else, held to what they may open now and to what they still may when it is answered. */
  async function askFor(reader, command, together) {
    const wrong = refusal(command, together, validPersonCommand);
    if (wrong !== null) return wrong;
    // Asked before anything about the Mac: somebody who is nobody here learns nothing of it.
    if (people.rulesFor(reader) === null) return refused();
    const { ws, old } = theMac();
    if (ws === null) return old ? macOld() : personAsleep();
    if (!(await allowed(ws))) return personAsleep();
    if (waiting.size >= MAX_WAITING) return busy();
    const rules = people.rulesFor(reader);
    if (rules === null || theMac().ws !== ws) return rules === null ? refused() : personAsleep();
    const sent = JSON.stringify(rules);
    if (size(sent) > PERSON_RULES_BYTES) return macTooLarge();
    const response = await ask(ws, { type: "person", command, rules });
    const changes = changesNotes(command);
    if (response === null || !(await allowed(ws))) return changes ? macUncertain() : personAsleep();
    const after = people.rulesFor(reader);
    if (after === null && !changes) return refused();
    // What they may open changed while the Mac was answering by the older settings.
    return JSON.stringify(after) === sent ? response : changes ? macUncertain() : macBusy();
  }

  /** An owner sees who a place is open to. Kept here, so it is answered whether or not the Mac is awake. */
  const access = ({ ids }) => {
    const found = people.access(ids);
    return found === null ? invalid() : result({ result: found });
  };

  /** An owner shares a place or closes it. Kept here first: until the Mac has it too, more people see no more. */
  async function share(change) {
    const { ws } = theMac();
    const awake = ws !== null && (await allowed(ws));
    const asked = people.shared(change ?? {});
    if (asked === "invalid") return invalid();
    if (asked === "conflict") return result({ error: "conflict" }, 409);
    if (!awake && asked.tell.open) return personAsleep();
    people.keep(asked.next);
    if (!awake) return result({ result: { version: asked.next.version } });
    const response = await ask(ws, { type: "share", command: asked.tell });
    if (response === null) return asked.tell.open ? macUncertain() : result({ result: { version: asked.next.version } });
    // Closed is closed, whatever else the Mac is busy with. Only a place it doesn't have is taken back.
    if (response.ok || (!asked.tell.open && response.status !== 404)) return result({ result: { version: asked.next.version } });
    people.undo(asked);
    return response;
  }

  function joined(held, ready) {
    const pair = deps.pair?.() ?? new WebSocketPair();
    const server = pair[1];
    state.acceptWebSocket(server, [TAG]);
    server.serializeAttachment(held);
    server.send(JSON.stringify(ready));
    // It may have changed while it was away.
    live.changed("tree");
    return deps.upgraded?.(pair[0]) ?? new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** The Mac's answer, or null when none came: asleep with its socket still open. The next caller is told at once. */
  function ask(ws, frame) {
    const { machine, workspace, share: session, actor } = facts(ws);
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const lost = () => (finish(null), close(ws, 4410));
      const timer = setTimeout(lost, deps.timeoutMs ?? OWN_TIMEOUT_MS);
      function finish(reply) {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(reply);
      }
      waiting.set(id, { ws, finish });
      try {
        ws.send(JSON.stringify({ id, actor, machine, workspace, share: session, ...frame }));
      } catch {
        lost();
      }
    });
  }

  async function fetch(request) {
    const route = JSON.parse(request.headers.get(DEVICE_HEADER) ?? "null");
    if (!validId(route?.workspace) || !validId(route.actor)) return refused();
    // An object nothing was ever kept in names no workspace yet. One that does must be this one.
    const pinned = store.rows.workspaceId();
    if (pinned !== null && pinned !== route.workspace) return refused();
    if (route.operation === "socket") return request.headers.get("Upgrade")?.toLowerCase() === "websocket" ? await accept(route) : invalid();
    if (request.method !== "POST") return invalid();
    if (route.operation === "unbound") {
      const used = store.rows.home() !== "bucket" || store.rows.list({ limit: 1 }).rows.length !== 0;
      return used ? result({ error: "already_hosted" }, 409) : result({ ok: true });
    }
    const { command, reader, together: made } = await request.json();
    const together = made === true;
    const owns = route.own === true && (members.home() !== ACCESS_HOMES.OBJECT || members.member(route.actor)?.role === "owner");
    if (route.operation === "access") return owns ? access(command) : refused();
    if (route.operation === "share") return owns ? await share(command) : refused();
    // Changed at the Mac itself, which asks nobody: its own window says so here.
    if (route.operation === "touched") return owns ? (live.changed(command?.kind), result({ result: null })) : refused();
    if (route.operation !== "ask") return invalid();
    // Another owner's Mac answers an owner who has none here, as it would anybody else.
    const mine = route.own === true && (reader === null || ownMac(route.actor) !== undefined || theMac().ws === null);
    const answer = mine ? await askOwn(route, command, together) : reader === null ? refused() : await askFor({ ...reader, actor: route.actor }, command, together);
    // 504: no answer came, so it may have landed.
    if (answer.ok || answer.status === 504) live.changed(macChange(command?.op));
    return answer;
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
    // The Mac is on and could not do it.
    else pending.finish(result({ error: "mac_failed" }, 502));
  }
  return { live, fetch, owns: (ws) => ws.deserializeAttachment?.()?.tag === TAG, message, closed, people };
}

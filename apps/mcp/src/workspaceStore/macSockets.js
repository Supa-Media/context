/**
 * The person's own Mac, while it is online: one WebSocket per Mac, held by
 * the workspace object of their personal workspace, over which the gateway
 * asks the Mac something and waits for its answer
 * (docs/decisions/communications/messages-live.md).
 *
 * The gateway's `/messages/mac/socket` route has already checked who may open
 * one (`communications/macLink.js`) and named the grant and its deadline in one
 * header. Taking that connection back closes its sockets at once
 * (`accessWatch.js`), and a socket never outlives 15 minutes.
 *
 * What an ask may rely on:
 *
 * - **Nothing is queued and nothing is asked twice.** A Mac that is not
 *   connected answers `offline` now; an ask id seen before is refused.
 * - **`offline` means the Mac was never asked.** A laptop that went to sleep
 *   leaves a socket that still looks open, and a frame sent into it can arrive
 *   when the lid opens, long after the person was told it failed. So every ask
 *   knocks first, and is sent only once the Mac has answered the knock.
 * - **`timeout` means the Mac took the ask and we never heard back.** It may
 *   have done it, so a caller that sends something must not send it again.
 *
 * Asks and answers live in memory for as long as one call waits; no row, log
 * or attachment ever holds one. A socket's own facts (the Mac's name, the ops
 * it offers, its deadline) ride on its attachment, so it hibernates. The one row
 * kept is when a Mac was last here, so that "offline" can be told from "never".
 */

/** The header the gateway's route names the grant and its deadline in; it sets it on a request built from nothing. */
export const MAC_HEADER = "x-context-mac";
/** The path a socket arrives on, inside the object. */
export const MAC_OBJECT_PATH = "/mac";
/** A socket lives at most this long, then the Mac connects again and its grant is checked again. */
export const MAC_SOCKET_MAX_MS = 15 * 60 * 1000;
/** How long a Mac has to answer a knock before it counts as asleep. */
export const KNOCK_MS = 5_000;
export const DEFAULT_ASK_MS = 20_000;
/** The first text a Mac sends may wait on Messages to open (100 seconds), and a little more. */
export const MAX_ASK_MS = 120_000;
/** The longest frame read from a Mac: an answer is at most 512 KB, and JSON may escape it larger. */
export const MAX_FRAME_CHARS = 1_000_000;
/** The Mac sends this every 30 seconds; the platform answers it without waking the object. */
export const PING = "mac:ping";
export const PONG = "mac:pong";
/** A Mac unheard of for this long is shown offline: three pings missed. */
export const STALE_MS = 100_000;
export const CLOSE_PROTOCOL = 1008;
export const CLOSE_REAUTH = 4401;
export const CLOSE_ASLEEP = 4408;

const TAG = "mac";
const MAX_WAITING = 32;
const MAX_SOCKETS = 16;
const SEEN_KEPT = 1_000;
const MAX_OPS = 20;
const OP = /^[a-z]{1,20}\.[a-z_]{1,30}$/;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const CODE = /^[a-z_]{1,40}$/;

export const isMacOp = (op) => typeof op === "string" && OP.test(op);
const no = (code, extra = {}) => ({ ok: false, code, ...extra });
const isPlain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The Mac's hello, or null: a stable id for this Mac, its name, and the ops it offers. */
function readHello(frame) {
  if (typeof frame.device !== "string" || !ID.test(frame.device)) return null;
  if (typeof frame.name !== "string" || !Array.isArray(frame.ops) || frame.ops.length > MAX_OPS || !frame.ops.every(isMacOp)) return null;
  // The name is shown to people: one line, no control characters.
  const name = frame.name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim().slice(0, 80);
  return { device: frame.device, name: name || "Mac", ops: [...new Set(frame.ops)] };
}

/** What a Mac's answer frame says, rebuilt field by field. */
function readAnswer(frame) {
  if (frame.ok === true) return { ok: true, value: frame.value ?? null };
  const message = typeof frame.message === "string" ? { message: frame.message.slice(0, 300) } : {};
  return no(typeof frame.code === "string" && CODE.test(frame.code) ? frame.code : "failed", message);
}

/**
 * @param {{acceptWebSocket: Function, getWebSockets: Function}} state  the Durable Object's state
 * @param {{exec: Function}} sql
 * @param {{now?: () => number, pair?: () => [WebSocket, WebSocket], upgraded?: (client: WebSocket) => Response, schedule?: Function, cancel?: Function}} [deps]
 */
export function macSockets(state, sql, deps = {}) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_mac_seen (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL)");
  const now = deps.now ?? (() => Date.now());
  const pair = deps.pair ?? (() => {
    const made = new WebSocketPair();
    return [made[0], made[1]];
  });
  const upgraded = deps.upgraded ?? ((client) => new Response(null, { status: 101, webSocket: client }));
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = deps.cancel ?? ((timer) => clearTimeout(timer));
  /** Ask id → who is waiting: `{ socket, stage: "knock" | "ask", settle }`. */
  const waiting = new Map();
  const seen = new Set();

  const factsOf = (ws) => {
    try {
      const held = ws.deserializeAttachment();
      return held && held.mac === true ? held : null;
    } catch {
      return null;
    }
  };
  const send = (ws, message) => {
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  };
  /** Everyone waiting on this socket is answered: asked already is `timeout`, still knocking is `offline`. */
  const letGo = (socket) => {
    for (const held of [...waiting.values()]) if (held.socket === socket) held.settle(no(held.stage === "ask" ? "timeout" : "offline"));
  };
  const close = (ws, code, reason) => {
    const facts = factsOf(ws);
    if (facts) letGo(facts.id);
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  };
  const open = () => state.getWebSockets(TAG).filter((ws) => ws.readyState === undefined || ws.readyState === 1);
  const sawOne = () => sql.exec("INSERT INTO ws_mac_seen (id, at) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at", now());
  const lastSeen = () => {
    const at = sql.exec("SELECT at FROM ws_mac_seen WHERE id = 1").toArray()[0]?.at;
    return Number.isFinite(at) ? { lastSeenAt: at } : {};
  };
  const heardAt = (ws, facts) => {
    const ponged = state.getWebSocketAutoResponseTimestamp?.(ws);
    return Math.max(facts.openedAt, ponged ? Number(ponged) : 0);
  };

  /** The Macs that may be asked now, the longest connected first, so two Macs never take turns. */
  const ready = () =>
    open()
      .map((ws) => ({ ws, facts: factsOf(ws) }))
      .filter(({ ws, facts }) => facts?.device && facts.retired !== true && facts.deadline > now() && now() - heardAt(ws, facts) < STALE_MS)
      .sort((a, b) => a.facts.since - b.facts.since || a.facts.device.localeCompare(b.facts.device));

  /** Sends one frame and waits for the Mac's reply to it, whatever ends the wait. */
  const exchange = (ws, facts, id, stage, frame, ms) =>
    new Promise((resolve) => {
      let timer = null;
      const settle = (answer) => {
        if (waiting.get(id)?.settle !== settle) return;
        waiting.delete(id);
        cancel(timer);
        resolve(answer);
      };
      waiting.set(id, { socket: facts.id, stage, settle });
      timer = schedule(() => settle(no(stage === "ask" ? "timeout" : "offline")), ms);
      if (!send(ws, frame)) settle(no("offline"));
    });

  return {
    owns: (ws) => factsOf(ws) !== null,

    /** A socket the gateway's route already cleared. It can be asked nothing until its hello. */
    accept(request) {
      let named = null;
      try {
        named = JSON.parse(request.headers.get(MAC_HEADER) ?? "null");
      } catch {
        named = null;
      }
      if (!isPlain(named) || !Number.isFinite(named.deadline) || typeof named.grantId !== "string" || named.grantId === "") return new Response("bad mac", { status: 400 });
      // Sockets past their time that never said goodbye are cleared as new ones come.
      for (const ws of open()) if ((factsOf(ws)?.deadline ?? 0) + MAX_ASK_MS < now()) close(ws, CLOSE_REAUTH, "reconnect");
      if (open().length >= MAX_SOCKETS) return new Response("too many connections", { status: 429 });
      const [client, server] = pair();
      state.acceptWebSocket(server, [TAG]);
      if (typeof WebSocketRequestResponsePair === "function") state.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair(PING, PONG));
      const deadline = Math.min(named.deadline, now() + MAC_SOCKET_MAX_MS);
      server.serializeAttachment({ mac: true, id: crypto.randomUUID(), grantId: named.grantId, openedAt: now(), deadline });
      return upgraded(client);
    },

    message(ws, raw) {
      const facts = factsOf(ws);
      if (!facts) return;
      if (raw === PING) {
        // Only where the platform does not answer pings itself: heard from now, then answered.
        ws.serializeAttachment({ ...facts, openedAt: now() });
        return void ws.send(PONG);
      }
      let frame = null;
      try {
        frame = typeof raw === "string" && raw.length <= MAX_FRAME_CHARS ? JSON.parse(raw) : null;
      } catch {
        frame = null;
      }
      if (!isPlain(frame)) return close(ws, CLOSE_PROTOCOL, "unreadable frame");
      if (!facts.device) {
        const hello = frame.type === "hello" ? readHello(frame) : null;
        if (hello === null) return close(ws, CLOSE_PROTOCOL, "hello first");
        // The same Mac connecting again takes over: the older socket is asked nothing new, and finishes what it was
        // asked. It keeps its place in the order, so a reconnect never moves asks to the person's other Mac.
        let since = now();
        for (const other of open()) {
          const held = factsOf(other);
          if (!held || held.id === facts.id || held.device !== hello.device) continue;
          since = Math.min(since, held.since);
          other.serializeAttachment({ ...held, retired: true });
          send(other, { type: "replaced" });
        }
        ws.serializeAttachment({ ...facts, ...hello, since });
        sawOne();
        return void send(ws, { type: "welcome", forMs: Math.max(0, facts.deadline - now()) });
      }
      const held = typeof frame.id === "string" ? waiting.get(frame.id) : undefined;
      // Only the Mac that was asked answers, and only what it is waiting to answer; a late answer changes nothing.
      if (held && held.socket === facts.id) {
        if (frame.type === "here" && held.stage === "knock") return held.settle({ ok: true });
        if (frame.type === "answer" && held.stage === "ask") return held.settle(readAnswer(frame));
      }
      if (frame.type !== "here" && frame.type !== "answer") close(ws, CLOSE_PROTOCOL, "unknown frame");
    },

    closed(ws) {
      const facts = factsOf(ws);
      if (!facts) return;
      letGo(facts.id);
      if (facts.device) sawOne();
    },

    /** Closes every socket opened on one of these grants, just revoked. */
    lockOut(grantIds) {
      for (const ws of open()) if (grantIds.has(factsOf(ws)?.grantId)) close(ws, CLOSE_REAUTH, "reconnect");
    },

    /** Whether a Mac is connected, and what it offers, without asking it. */
    state() {
      const macs = ready().map(({ facts }) => ({ device: facts.device, name: facts.name, ops: facts.ops }));
      return { online: macs.length > 0, name: macs[0]?.name ?? null, ops: macs[0]?.ops ?? [], macs, ...lastSeen() };
    },

    /** One ask, answered once. `device` holds it to one Mac, for a caller whose earlier ask that Mac answered. */
    async ask({ id, op, args, timeoutMs, device }) {
      if (typeof id !== "string" || !ID.test(id) || !isMacOp(op) || !isPlain(args)) return no("bad_ask");
      if (seen.has(id)) return no("repeated");
      seen.add(id);
      if (seen.size > SEEN_KEPT) seen.delete(seen.values().next().value);
      if (waiting.size >= MAX_WAITING) return no("busy");
      const macs = ready().filter(({ facts }) => device === undefined || facts.device === device);
      if (macs.length === 0) return no("offline", lastSeen());
      const able = macs.filter(({ facts }) => facts.ops.includes(op));
      if (able.length === 0) return no("not_supported");
      const wait = Math.min(MAX_ASK_MS, Math.max(1, Number(timeoutMs) || DEFAULT_ASK_MS));
      for (const { ws, facts } of able) { // speed: in order, the next Mac is asked only when this one is asleep
        const here = await exchange(ws, facts, id, "knock", { type: "knock", id }, KNOCK_MS);
        if (!here.ok) {
          // Asleep, or gone without closing. Nothing was asked of it, so the person's other Mac may be.
          close(ws, CLOSE_ASLEEP, "no answer");
          continue;
        }
        const answer = await exchange(ws, facts, id, "ask", { type: "ask", id, op, args, timeoutMs: wait }, wait);
        return { ...answer, device: facts.device, name: facts.name };
      }
      return no("offline", lastSeen());
    },
  };
}

export const MAC_OPS = Object.freeze({ ASK: "ws.mac.ask", STATE: "ws.mac.state" });

/** A `ws.mac.*` call, or null when `op` is not one. Who may ask was checked by the gateway (`communications/macLink.js`). */
export async function serveMacCall(store, op, fields) {
  if (op !== MAC_OPS.ASK && op !== MAC_OPS.STATE) return null;
  if (!store.macSockets) return Response.json(op === MAC_OPS.ASK ? no("offline") : { online: false, name: null, ops: [], macs: [] });
  return Response.json(op === MAC_OPS.ASK ? await store.macSockets.ask(fields) : store.macSockets.state());
}

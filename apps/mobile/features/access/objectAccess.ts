/**
 * The access screens' socket to the objects that hold who may reach what
 * (`GET /presence/access` on the gateway; decided by the owner, 2026-11-01).
 * One socket per side and workspace:
 * - `workspace`: that workspace's members and invitations;
 * - `person`: this person's own reach, invitations, connected apps and
 *   "shared with me", from their personal workspace's object.
 *
 * The console grant's token is traded for a one-use ticket, offered as a
 * subprotocol beside `context.access`, as the tree's socket does.
 *
 * What the socket can say, and what the screens do about it:
 * - a topic's rows: show them, in place of the Convex query's;
 * - `not_served` for a topic: read that topic from Convex as before;
 * - closed as not served (nothing asked for is in the object yet), or as
 *   forbidden (the object does not count this person as a member): read
 *   Convex, and ask the object again after a while, so a workspace switched
 *   over later moves to it without a reload;
 * - closed to be authorized again (every five minutes, or the person lost
 *   access): reconnect at once with a fresh grant;
 * - anything else: reconnect after a growing wait.
 *
 * A socket that was answering and closed in either of those two ways keeps what
 * it last said for up to `RECONNECT_GRACE_MS` while the next one opens. Handing
 * every topic to Convex at each close made every open app read all of them there
 * every five minutes, and all of them at once after each deploy. A refusal on
 * the way back (the ticket, or a socket that closes before it opens) ends the
 * wait at once: that is how an access taken away clears the screen.
 *
 * A write (`run`) is answered by the object; while the socket is not open or
 * the object does not serve the write, it rejects with `not_served` and the
 * caller makes the Convex call instead.
 */

import type { GrantRefresh } from "../agent/consoleGrantCache";
import {
  ACCESS_CLOSE_FORBIDDEN,
  ACCESS_CLOSE_NOT_SERVED,
  ACCESS_CLOSE_REAUTH,
  ACCESS_PROTOCOL,
  ACCESS_SOCKET_PATH,
  decodeServerFrame,
  opFrame,
  pingFrame,
  subFrame,
} from "@context/shared/src/accessFrames.cjs";
import { fetchLiveTicket, ticketProtocols } from "@context/shared/src/liveTicket.cjs";

export type AccessSide = "workspace" | "person";

/** How long a side the object does not serve reads Convex before the object is asked again. */
export const NOT_SERVED_RETRY_MS = 5 * 60_000;
const PING_MS = 30_000;
const MAX_BACKOFF_MS = 30_000;
const OP_TIMEOUT_MS = 15_000;
/** How long a topic's last answer stands while a socket that was answering is opened again. */
export const RECONNECT_GRACE_MS = 10_000;

export function accessSocketUrl(gatewayOrigin: string, side: AccessSide): string {
  const url = new URL(ACCESS_SOCKET_PATH, gatewayOrigin);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  url.searchParams.set("of", side);
  return url.toString();
}

/** The socket's subprotocols: its protocol and a one-use ticket, never the token (`apps/mcp/src/live/ticket.js`). */
export function accessSocketProtocols(ticket: string): string[] {
  return ticketProtocols(ACCESS_PROTOCOL, ticket);
}

export function backoffMs(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.max(0, failures));
}

/** A write the object refused, with its fixed code (`not_served` means: make the Convex call). */
export class AccessRefusal extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "AccessRefusal";
  }
}

interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface ObjectAccessOptions {
  gatewayOrigin: string;
  side: AccessSide;
  /** The console grant's token; a `rejected` one is replaced, once for everyone holding it. Rejects when there is none. */
  token: (refresh: GrantRefresh) => Promise<string>;
  /** A topic's rows from the object, or `undefined` when the object does not serve it (read Convex). */
  onTopic: (topic: string, rows: unknown | undefined) => void;
  /** For tests: the socket and the clock. */
  open?: (url: string, protocols: string[]) => SocketLike;
  /** For tests: trade the token for a socket ticket (`POST /presence/ticket`). */
  ticket?: (token: string) => Promise<string>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface ObjectAccess {
  /** The topics to keep live; sent now when open, and again on every reconnect. */
  subscribe(topics: readonly string[]): void;
  /** One write, answered by the object; rejects with an `AccessRefusal`. */
  run(op: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): void;
}

const OPEN = 1;

export function openObjectAccess(options: ObjectAccessOptions): ObjectAccess {
  const open = options.open ?? ((url: string, protocols: string[]) => new WebSocket(url, protocols) as unknown as SocketLike);
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const { side } = options;
  let topics: readonly string[] = [];
  let socket: SocketLike | null = null;
  let stopped = false;
  let failures = 0;
  let refresh: GrantRefresh = false;
  let retry: unknown = null;
  let ping: unknown = null;
  let nextOp = 0;
  /** Topics this or the last socket answered with rows. */
  const answered = new Set<string>();
  /** Topics standing on the last socket's answer, and when that ends. */
  const standing = new Set<string>();
  let grace: unknown = null;
  const waiting = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: unknown }>();

  const clear = () => {
    if (retry !== null) clearTimer(retry);
    if (ping !== null) clearTimer(ping);
    retry = null;
    ping = null;
  };
  const later = (ms: number) => {
    clear();
    if (!stopped) retry = setTimer(() => void connect(), ms);
  };
  const keepAlive = () => {
    ping = setTimer(() => {
      if (socket?.readyState === OPEN) socket.send(pingFrame());
      keepAlive();
    }, PING_MS);
  };
  const endGrace = () => {
    if (grace !== null) clearTimer(grace);
    grace = null;
    standing.clear();
  };
  /** One topic's answer from the socket that is open now. */
  const heard = (topic: string, rows: unknown | undefined) => {
    if (rows === undefined) answered.delete(topic);
    else answered.add(topic);
    standing.delete(topic);
    if (standing.size === 0) endGrace();
    options.onTopic(topic, rows);
  };
  /** Every write in flight refused so its caller asks Convex, and every topic handed back but those in `kept`. */
  const unserved = (kept?: ReadonlySet<string>) => {
    for (const topic of topics) if (kept?.has(topic) !== true) options.onTopic(topic, undefined);
    if (kept === undefined) {
      answered.clear();
      endGrace();
    }
    for (const [id, held] of waiting) {
      clearTimer(held.timer);
      held.reject(new AccessRefusal("not_served"));
      waiting.delete(id);
    }
  };

  /** The socket was answering and dropped: what it said stands until the next one answers, or the wait ends. */
  const hold = () => {
    for (const topic of topics) if (answered.has(topic)) standing.add(topic);
    unserved(standing);
    if (standing.size === 0 || grace !== null) return;
    grace = setTimer(() => {
      const over = [...standing];
      endGrace();
      for (const topic of over) {
        answered.delete(topic);
        if (topics.includes(topic)) options.onTopic(topic, undefined);
      }
    }, RECONNECT_GRACE_MS);
  };

  const connect = async () => {
    if (stopped) return;
    let token: string;
    try {
      token = await options.token(refresh);
    } catch {
      unserved();
      failures += 1;
      return later(failures >= 3 ? NOT_SERVED_RETRY_MS : backoffMs(failures - 1));
    }
    refresh = false;
    if (stopped) return;
    // The socket carries a one-use ticket, never the token (`apps/mcp/src/live/ticket.js`).
    let ticket: string;
    try {
      ticket = await (options.ticket ?? ((value: string) => fetchLiveTicket({ gatewayOrigin: options.gatewayOrigin, token: value, socket: ACCESS_SOCKET_PATH })))(token);
    } catch (error) {
      const status = (error as { status?: number })?.status;
      // Refused ends the wait. A gateway that could not answer (a deploy, the network) leaves it to run out.
      if (standing.size === 0 || (status !== undefined && status < 500)) unserved();
      failures += 1;
      // A token the gateway refused is minted afresh next time.
      if (status === 401) refresh = { rejected: token };
      return later(failures >= 3 ? NOT_SERVED_RETRY_MS : backoffMs(failures - 1));
    }
    if (stopped) return;
    let opened = false;
    const live = open(accessSocketUrl(options.gatewayOrigin, side), accessSocketProtocols(ticket));
    socket = live;
    live.onopen = () => {
      opened = true;
      live.send(subFrame(topics));
      keepAlive();
    };
    live.onmessage = (event) => {
      const frame = decodeServerFrame(side, typeof event.data === "string" ? event.data : null);
      if (frame === null) return;
      if (frame.t === "rows") {
        failures = 0;
        heard(frame.topic, frame.rows);
      } else if (frame.t === "not_served") {
        heard(frame.topic, undefined);
      } else if (frame.t === "ack") {
        const held = waiting.get(frame.id);
        if (held === undefined) return;
        waiting.delete(frame.id);
        clearTimer(held.timer);
        if (frame.ok) held.resolve(frame.result);
        else held.reject(new AccessRefusal(frame.error));
      }
    };
    live.onerror = () => {};
    live.onclose = (event) => {
      if (socket === live) socket = null;
      clear();
      if (stopped || !opened || event.code === ACCESS_CLOSE_NOT_SERVED || event.code === ACCESS_CLOSE_FORBIDDEN) unserved();
      else hold();
      if (stopped) return;
      if (event.code === ACCESS_CLOSE_NOT_SERVED || event.code === ACCESS_CLOSE_FORBIDDEN) return later(NOT_SERVED_RETRY_MS);
      // Every five minutes, to check the grant again. Buying the next ticket is that check, with the same token.
      if (event.code === ACCESS_CLOSE_REAUTH) return later(0);
      failures += 1;
      // Refused before it opened. The ticket was bought with the token a moment ago, so the token is good and none is
      // minted: a token refused for real is refused at the ticket (401), above.
      // A gateway that keeps refusing (no object here, an older deployment) is asked again only after a while.
      if (!opened && failures >= 3) return later(NOT_SERVED_RETRY_MS);
      later(backoffMs(failures - 1));
    };
  };

  void connect();
  return {
    subscribe(next) {
      topics = [...new Set(next)];
      // A topic nobody watches any more must not keep the wait running for the next drop.
      for (const topic of [...standing]) if (!topics.includes(topic)) standing.delete(topic);
      if (standing.size === 0) endGrace();
      if (socket?.readyState === OPEN) socket.send(subFrame(topics));
    },
    run(op, args = {}) {
      const live = socket;
      if (stopped || live === null || live.readyState !== OPEN) return Promise.reject(new AccessRefusal("not_served"));
      nextOp += 1;
      const id = `op${nextOp}`;
      return new Promise((resolve, reject) => {
        const timer = setTimer(() => {
          waiting.delete(id);
          reject(new AccessRefusal("timeout"));
        }, OP_TIMEOUT_MS);
        waiting.set(id, { resolve, reject, timer });
        live.send(opFrame(id, op, args));
      });
    },
    close() {
      stopped = true;
      clear();
      const live = socket;
      socket = null;
      unserved();
      try {
        live?.close(1000, "done");
      } catch {
        // Already closing.
      }
    },
  };
}

/**
 * The Tex page's socket to the gateway (`GET /tex/page/live`), modelled on the
 * file tree's (`features/console/files/fileBrowser/objectTree.ts`).
 *
 * The console grant is traded for a one-use ticket, offered as a subprotocol
 * beside `context.tex-page`: no token is in the URL or on the socket. On open the page says which chat it shows; the gateway pushes a
 * patch whenever anything on it changes, someone else's edit in a group
 * included. Closed to be authorized again (4001) after a steady stretch: reconnect at once, the
 * grant re-checked at join, which is how a person taken out of a group stops seeing it.
 * A socket that opens and soon drops, whatever the reason, waits longer each time: every
 * reconnect loads the page again, which kept an object that was out of memory restarting (2026-12-25).
 * Refused (4403/4404): the page re-reads on a timer instead and asks the socket
 * again after a while. Anything else: reconnect after a growing wait.
 */

import { fetchLiveTicket, ticketProtocols } from "@context/shared/src/liveTicket.cjs";

export const TEX_PAGE_PROTOCOL = "context.tex-page";
export const TEX_PAGE_SOCKET_PATH = "/tex/page/live";
export const TEX_PAGE_CLOSE_REAUTH = 4001;
export const TEX_PAGE_CLOSE_REFUSED = new Set([4403, 4404]);
export const REFUSED_RETRY_MS = 5 * 60_000;
const PING_MS = 30_000;
const MAX_BACKOFF_MS = 30_000;
/** A socket open this long was a good one: the next drop starts the waits over. */
export const STEADY_MS = 60_000;

export interface PatchFrame {
  section: string;
  value?: unknown;
}

/**
 * The socket's address. The gateway decides at the upgrade whose page and which chat this is (`http/texPage/live.js`
 * reads `handle` and `chat` from the query), and opens the socket on that chat's own Tex object, so both ride here:
 * without them every socket was refused as someone else's page and the history only moved on the fallback timer
 * (Dev, 2026-11-03: "the history is not staying up to date"). Neither is a secret; the grant never rides here.
 */
export function liveSocketUrl(gatewayOrigin: string, handle?: string, chat?: string): string {
  const url = new URL(TEX_PAGE_SOCKET_PATH, gatewayOrigin);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  if (handle !== undefined) url.searchParams.set("handle", handle);
  if (chat !== undefined) url.searchParams.set("chat", chat);
  return url.toString();
}

/** The socket's subprotocols: its protocol and a one-use ticket, never the token (`apps/mcp/src/live/ticket.js`). */
export function liveProtocols(ticket: string): string[] {
  return ticketProtocols(TEX_PAGE_PROTOCOL, ticket);
}

export function backoffMs(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.max(0, failures));
}

/** A server frame, or null for anything that is not a patch. */
export function readPatch(data: unknown): PatchFrame | null {
  if (typeof data !== "string" || data.length > 1_000_000) return null;
  let frame: unknown;
  try {
    frame = JSON.parse(data);
  } catch {
    return null;
  }
  if (frame === null || typeof frame !== "object") return null;
  const f = frame as Record<string, unknown>;
  if (f.t !== "patch" || typeof f.section !== "string") return null;
  return "value" in f ? { section: f.section, value: f.value } : { section: f.section };
}

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface LiveOptions {
  gatewayOrigin: string;
  handle: string;
  chat: string;
  token: (refresh: boolean) => Promise<string>;
  onPatch: (patch: PatchFrame) => void;
  /** Whether the socket is up: when it is not, the page re-reads on a timer. */
  onLive: (live: boolean) => void;
  open?: (url: string, protocols: string[]) => SocketLike;
  /** For tests: trade the token for a socket ticket (`POST /presence/ticket`). */
  ticket?: (token: string) => Promise<string>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

export interface Live {
  /** Switch the chat the socket follows. */
  watch(chat: string): void;
  close(): void;
}

const OPEN = 1;

export function openLive(options: LiveOptions): Live {
  const open = options.open ?? ((url: string, protocols: string[]) => new WebSocket(url, protocols) as unknown as SocketLike);
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = options.now ?? Date.now;
  let chat = options.chat;
  let socket: SocketLike | null = null;
  let stopped = false;
  /** Tries in a row that never opened a socket. */
  let failures = 0;
  /** Sockets in a row that opened and dropped before `STEADY_MS`. */
  let drops = 0;
  let refresh = false;
  let retry: unknown = null;
  let ping: unknown = null;
  const watchFrame = () => JSON.stringify({ t: "watch", handle: options.handle, chat });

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
      if (socket?.readyState === OPEN) socket.send(JSON.stringify({ t: "ping" }));
      keepAlive();
    }, PING_MS);
  };

  const connect = async () => {
    if (stopped) return;
    let token: string;
    try {
      token = await options.token(refresh);
    } catch {
      failures += 1;
      options.onLive(false);
      return later(failures >= 3 ? REFUSED_RETRY_MS : backoffMs(failures - 1));
    }
    refresh = false;
    if (stopped) return;
    // The socket carries a one-use ticket, never the token (`apps/mcp/src/live/ticket.js`).
    let ticket: string;
    try {
      ticket = await (options.ticket ?? ((value: string) => fetchLiveTicket({ gatewayOrigin: options.gatewayOrigin, token: value, socket: TEX_PAGE_SOCKET_PATH })))(token);
    } catch (error) {
      failures += 1;
      // A token the gateway refused is minted afresh next time.
      if ((error as { status?: number })?.status === 401) refresh = true;
      options.onLive(false);
      return later(failures >= 3 ? REFUSED_RETRY_MS : backoffMs(failures - 1));
    }
    if (stopped) return;
    let openedAt: number | null = null;
    const live = open(liveSocketUrl(options.gatewayOrigin, options.handle, chat), liveProtocols(ticket));
    socket = live;
    live.onopen = () => {
      if (socket !== live) return;
      openedAt = now();
      failures = 0;
      live.send(watchFrame());
      options.onLive(true);
      keepAlive();
    };
    live.onmessage = (event) => {
      if (socket !== live) return;
      const patch = readPatch(event.data);
      if (patch !== null) options.onPatch(patch);
    };
    live.onerror = () => {};
    live.onclose = (event) => {
      // A socket already put down (another chat, or closed) says nothing: the one after it is the page's.
      if (socket !== live) return;
      socket = null;
      clear();
      if (stopped) return;
      options.onLive(false);
      if (TEX_PAGE_CLOSE_REFUSED.has(event.code)) return later(REFUSED_RETRY_MS);
      if (openedAt !== null) {
        drops = now() - openedAt >= STEADY_MS ? 0 : drops + 1;
        return later(event.code === TEX_PAGE_CLOSE_REAUTH && drops === 0 ? 0 : backoffMs(drops));
      }
      failures += 1;
      refresh = failures === 1;
      later(failures >= 3 ? REFUSED_RETRY_MS : backoffMs(failures - 1));
    };
  };

  void connect();
  return {
    watch(next) {
      if (next === chat) {
        if (socket?.readyState === OPEN) socket.send(watchFrame());
        return;
      }
      // The socket is opened on one chat's object: another chat is another socket.
      chat = next;
      const was = socket;
      socket = null;
      clear();
      try {
        was?.close(1000, "another chat");
      } catch {
        // Already closing.
      }
      if (was !== null) options.onLive(false);
      failures = 0;
      void connect();
    },
    close() {
      stopped = true;
      clear();
      const live = socket;
      socket = null;
      try {
        live?.close(1000, "done");
      } catch {
        // Already closing.
      }
    },
  };
}

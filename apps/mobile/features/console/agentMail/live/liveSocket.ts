/**
 * Agent Mail's live socket (`GET /presence/mail`; frames in `packages/shared/src/mailFrames.cjs`). The console grant's
 * token buys a one-use ticket, so no token is on the socket. It reconnects as the file tree's does
 * (`files/fileBrowser/objectTree.ts`): at once when the grant must be checked again, after a growing wait otherwise,
 * and only now and then where this workspace's mail is not served live.
 */

import { MAIL_PROTOCOL, MAIL_SOCKET_PATH } from "@context/shared/src/mailFrames.cjs";
import { fetchLiveTicket, ticketProtocols } from "@context/shared/src/liveTicket.cjs";
import { backoffMs, NOT_SERVED_RETRY_MS } from "../../files/fileBrowser/objectTree";
import type { MailFrame, MailLive } from "../data/types";
import { timeOf } from "./wire";

const PING_MS = 30_000;
const CLOSE_REAUTH = 4001;
const OPEN = 1;

interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface LiveMailOptions {
  gatewayOrigin: string;
  token: (refresh: boolean) => Promise<string>;
  /** For tests. */
  open?: (url: string, protocols: string[]) => SocketLike;
  ticket?: (token: string) => Promise<string>;
}

/** A frame as the page hears it, or null for one that is not a frame of ours. */
export function frameOf(data: unknown): MailFrame | null {
  let frame: Record<string, unknown> | null = null;
  try {
    frame = typeof data === "string" ? (JSON.parse(data) as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
  if (frame === null || typeof frame !== "object") return null;
  if (frame.t === "not_served") return { t: "not_served" };
  if (frame.t === "mail") {
    const at = timeOf(frame.at);
    const { chat, thread, what } = frame;
    if (typeof chat !== "string" || typeof thread !== "string" || at === null || (what !== "message" && what !== "state" && what !== "seen")) return null;
    return { t: "mail", chat, thread, at, what };
  }
  if (frame.t === "asks") {
    const { you, directs, team } = (frame.counts ?? {}) as Record<string, unknown>;
    return [you, directs, team].every((each) => Number.isSafeInteger(each)) ? { t: "asks", counts: { you: you as number, directs: directs as number, team: team as number } } : null;
  }
  return null;
}

export function liveMail(options: LiveMailOptions): MailLive {
  const open = options.open ?? ((url: string, protocols: string[]) => new WebSocket(url, protocols) as unknown as SocketLike);
  const buy = options.ticket ?? ((token: string) => fetchLiveTicket({ gatewayOrigin: options.gatewayOrigin, token, socket: MAIL_SOCKET_PATH }));
  return (hear) => {
    let socket: SocketLike | null = null;
    let stopped = false;
    let failures = 0;
    let refresh = false;
    /** The page was told to ask for itself, or it was up before: what changed meanwhile is unknown. */
    let missed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;

    const clear = () => {
      if (retry !== null) clearTimeout(retry);
      if (ping !== null) clearInterval(ping);
      retry = null;
      ping = null;
    };
    const later = (ms: number) => {
      clear();
      if (!stopped) retry = setTimeout(() => void connect(), ms);
    };
    /** The page asks for itself until this is up again. */
    const failed = () => {
      failures += 1;
      missed = true;
      hear({ t: "not_served" });
      later(failures >= 3 ? NOT_SERVED_RETRY_MS : backoffMs(failures - 1));
    };

    const connect = async () => {
      let ticket: string;
      try {
        ticket = await buy(await options.token(refresh));
        refresh = false;
      } catch (error) {
        if (stopped) return;
        refresh = (error as { status?: number } | null)?.status === 401;
        return failed();
      }
      if (stopped) return;
      const url = new URL(MAIL_SOCKET_PATH, options.gatewayOrigin);
      url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
      let notServed = false;
      let opened = false;
      const live = open(url.toString(), ticketProtocols(MAIL_PROTOCOL, ticket));
      socket = live;
      live.onopen = () => {
        opened = true;
        live.send(JSON.stringify({ t: "watch" }));
        ping = setInterval(() => {
          if (live.readyState === OPEN) live.send(JSON.stringify({ t: "ping" }));
        }, PING_MS);
        if (missed) hear({ t: "back" });
        missed = true;
      };
      live.onmessage = (event) => {
        const frame = frameOf(event.data);
        if (frame === null || stopped) return;
        if (frame.t === "not_served") notServed = true;
        else failures = 0;
        hear(frame);
      };
      live.onerror = () => {};
      live.onclose = (event) => {
        if (socket === live) socket = null;
        clear();
        if (stopped) return;
        if (notServed) return later(NOT_SERVED_RETRY_MS);
        if (event.code === CLOSE_REAUTH && opened) return later(0);
        // Refused before it opened: the grant may be why, so the next try mints a new one.
        refresh = !opened && failures === 0;
        failed();
      };
    };

    void connect();
    return () => {
      stopped = true;
      clear();
      const live = socket;
      socket = null;
      try {
        live?.close(1000, "done");
      } catch {
        // Already closing.
      }
    };
  };
}

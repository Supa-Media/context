/**
 * Agent Mail's live socket (`GET /presence/mail`; frames in `packages/shared/src/mailFrames.cjs`). The console grant's
 * token buys a one-use ticket, so no token is on the socket. It reconnects as the file tree's does
 * (`files/fileBrowser/objectTree.ts`): at once when the grant must be checked again, after a growing wait otherwise,
 * and only now and then where this workspace's mail is not served live.
 */

import { decodeMailServerFrame, MAIL_CLOSE_REAUTH, MAIL_PROTOCOL, MAIL_SOCKET_PATH, mailPingFrame, mailWatchFrame } from "@context/shared/src/mailFrames.cjs";
import { fetchLiveTicket, ticketProtocols } from "@context/shared/src/liveTicket.cjs";
import { backoffMs, NOT_SERVED_RETRY_MS } from "@context/mail/host/notes";
import { grantRetryAfterMs } from "@context/mail/host/places";
import type { GrantRefresh } from "@context/mail/host/start";
import type { MailFrame, MailLive } from "../data/types";
import { timeOf } from "./wire";

const PING_MS = 30_000;
const OPEN = 1;
/** Past the hourly limit's end, so a clock a little out does not ask too soon. */
const LIMIT_MARGIN_MS = 2_000;

/**
 * A deploy drops every open page's connection at once, and all of them asking for their lists together held up the
 * workspace's object for seconds (2026-12-22, 10:46 PM ET). So each asks at its own moment within this.
 */
export const SPREAD_MS = 2_000;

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
  token: (refresh: GrantRefresh) => Promise<string>;
  /** Whether the lists on screen were asked for well before this first came up, so what changed since is unknown. */
  askedEarlier?: () => boolean;
  /** For tests. */
  random?: () => number;
  open?: (url: string, protocols: string[]) => SocketLike;
  ticket?: (token: string) => Promise<string>;
}

/** A frame as the page hears it, its time read as the page's times are, or null for one the page has no use for. */
export function frameOf(data: unknown): MailFrame | null {
  const frame = decodeMailServerFrame(data);
  if (frame === null || frame.t === "pong") return null;
  if (frame.t !== "mail") return frame;
  const at = timeOf(frame.at);
  return at === null ? null : { ...frame, at };
}

export function liveMail(options: LiveMailOptions): MailLive {
  const open = options.open ?? ((url: string, protocols: string[]) => new WebSocket(url, protocols) as unknown as SocketLike);
  const buy = options.ticket ?? ((token: string) => fetchLiveTicket({ gatewayOrigin: options.gatewayOrigin, token, socket: MAIL_SOCKET_PATH }));
  return (hear) => {
    let socket: SocketLike | null = null;
    let stopped = false;
    let failures = 0;
    let refresh: GrantRefresh = false;
    /** The page was told to ask for itself, or it was up before: what changed meanwhile is unknown. */
    let missed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    let back: ReturnType<typeof setTimeout> | null = null;

    const clear = () => {
      if (retry !== null) clearTimeout(retry);
      if (ping !== null) clearInterval(ping);
      if (back !== null) clearTimeout(back);
      retry = null;
      ping = null;
      back = null;
    };
    const later = (ms: number) => {
      clear();
      if (!stopped) retry = setTimeout(() => void connect(), ms);
    };
    /** The page asks for itself until this is up again. */
    const failed = (afterMs: number | null = null) => {
      failures += 1;
      missed = true;
      hear({ t: "not_served" });
      // Out of grants for the hour: back when the limit ends, and the page then reads everything again.
      if (afterMs !== null) return later(afterMs + LIMIT_MARGIN_MS);
      later(failures >= 3 ? NOT_SERVED_RETRY_MS : backoffMs(failures - 1));
    };

    const connect = async () => {
      let ticket: string;
      let token = "";
      try {
        token = await options.token(refresh);
        refresh = false;
        ticket = await buy(token);
      } catch (error) {
        if (stopped) return;
        // Refused at the ticket: replaced, once for everyone holding it.
        if (token !== "" && (error as { status?: number } | null)?.status === 401) refresh = { rejected: token };
        return failed(grantRetryAfterMs(error));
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
        live.send(mailWatchFrame());
        ping = setInterval(() => {
          if (live.readyState === OPEN) live.send(mailPingFrame());
        }, PING_MS);
        if (missed) back = setTimeout(() => hear({ t: "back" }), (options.random ?? Math.random)() * SPREAD_MS);
        else if (options.askedEarlier?.() === true) hear({ t: "back" });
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
        if (event.code === MAIL_CLOSE_REAUTH && opened) return later(0);
        // Refused before it opened: its ticket was bought with the token a moment ago, so the token stands.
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

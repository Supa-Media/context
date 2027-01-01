import type { LocalNotesReply } from "@context/desktop-bridge";
import { isDefinitiveGrantRefusal } from "../../../agent/grantRefusal";
import { collaborationTransport } from "../../collaboration/transport";
import type { MacAsleep } from "./macAsleep";
import type { NotesDoor } from "./notesDoor";

/** Longer than the gateway waits for the Mac, so its answer about the Mac is the one heard. */
const WAIT_MS = 20_000;

/** Waits before a read the Mac was too busy for is asked again. */
const BUSY_MS = [250, 750, 1_500, 3_000];
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What the last answer says of that Mac: `checking` until there is one, `unreachable` when the way there failed. */
export type MacReach = "checking" | "awake" | "asleep" | "unreachable";

/** What changes something, so it is sent once. */
const CHANGES = new Set(["create", "save", "move", "trash", "share", "file_keep", "form"]);

/** `LocalNotes` for whoever is not at the Mac that holds them, with whether that Mac answered last. */
export type RelayedNotes = NotesDoor & Required<Pick<NotesDoor, "together">> & {
  asleep: () => MacAsleep | undefined;
  reach: () => MacReach;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Notes on a Mac, from another device or another person: the same commands `localNotes` takes, posted to the gateway,
 * which hands them to that Mac while it is on (`apps/mcp/src/http/ownMac.js`). Nothing is kept here.
 *
 * A change is posted once. Its answer can be lost after the Mac made it, so what to do next is the person's to say.
 * A read the gateway was too busy for is asked again, a little later each time.
 */
export function relayedNotes(
  endpoint: string,
  token: (refresh: false | { rejected: string }) => Promise<string>,
  send: typeof globalThis.fetch,
): RelayedNotes {
  let asleep: MacAsleep | undefined;
  let reach: MacReach = "checking";
  const listeners = new Set<() => void>();
  function heard(now: MacReach, next?: MacAsleep) {
    if (now === reach && next?.mac === asleep?.mac && next?.seen === asleep?.seen) return;
    reach = now;
    asleep = next;
    for (const listener of listeners) listener();
  }

  const post = (access: string, workspaceId: string, command: object, signal: AbortSignal) =>
    send(`${new URL(endpoint).origin}/device-workspace/own`, {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, command }),
    });

  async function ask(workspaceId: string, command: Record<string, unknown>): Promise<LocalNotesReply> {
    // A piece of a file may be sent twice: the Mac keeps it once.
    const changes = CHANGES.has(String(command.op));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WAIT_MS);
    let sent = false;
    try {
      let access = await token(false);
      sent = true;
      let reply = await post(access, workspaceId, command, controller.signal);
      // Refused before the Mac was asked, so a change is safe to send again with a fresh grant.
      if (reply.status === 401) {
        access = await token({ rejected: access });
        reply = await post(access, workspaceId, command, controller.signal);
      }
      for (const wait of changes ? [] : BUSY_MS) {
        if (reply.status !== 429) break;
        await pause(wait);
        reply = await post(access, workspaceId, command, controller.signal);
      }
      const body = (await reply.json()) as { result?: unknown; error?: string; mac?: unknown; seen?: unknown };
      if (reply.ok && "result" in body) {
        // A form is refused in words, which don't tell a computer that is asleep from an answer that won't do.
        if (command.op !== "form" || (body.result as { ok?: boolean } | null)?.ok === true) heard("awake");
        return { ok: true, value: body.result };
      }
      if (body.error === "mac_asleep") {
        const now = { mac: typeof body.mac === "string" ? body.mac : null, seen: body.seen === true };
        heard("asleep", now);
        return { ok: false, status: 503, error: "mac_asleep", ...now };
      }
      if (body.error === "mac_uncertain") return { ok: false, status: 504, error: "mac_uncertain" };
      // The way there is fine: this person may not do that, or that Mac's app can't yet.
      if (reply.status === 403 || body.error === "mac_old") {
        heard("awake");
        return { ok: false, status: reply.status, error: reply.status === 403 ? "forbidden" : "mac_old" };
      }
      // What the Mac itself answered with means the same here as on that Mac. Anything else is about the way there.
      if ([400, 404, 409, 413].includes(reply.status)) {
        heard("awake");
        return { ok: false, status: reply.status };
      }
      // Busy is a Mac that is there with more to do than it can take.
      heard(reply.status === 429 ? "awake" : "unreachable");
      return { ok: false, status: 503, error: "unreachable" };
    } catch (error) {
      heard("unreachable");
      if (isDefinitiveGrantRefusal(error)) return { ok: false, status: 403, error: "unreachable" };
      return { ok: false, status: 503, error: sent && changes ? "mac_uncertain" : "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }

  // The gateway's own door for typing together, which hands it to that Mac (`apps/mcp/src/live/localTyping.js`).
  const typing = collaborationTransport(new URL(endpoint).origin, (rejected) => token(rejected === undefined ? false : { rejected }), send);
  async function together(_workspaceId: string, asked: Parameters<typeof typing.request>[1]) {
    const access = await typing.mint();
    // Opening a note is asked again while the way there is busy: given up on, it would be typed in alone. Typing has retries of its own.
    const waits = asked.update === undefined && asked.replacement === undefined ? BUSY_MS.slice(0, 2) : [];
    let bearer = access;
    let renewed = false;
    for (;;) {
      try {
        return await typing.request(bearer, asked);
      } catch (error) {
        const said = (status: string) => error instanceof Error && error.message === status;
        if (said("401") && !renewed) {
          renewed = true;
          bearer = await typing.mint(access);
        } else if (said("429") && waits.length > 0) await pause(waits.shift()!);
        else throw error;
      }
    }
  }

  return Object.assign(ask, {
    together,
    asleep: () => asleep,
    reach: () => reach,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  });
}

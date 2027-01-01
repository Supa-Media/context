/**
 * The app's side of Agent Mail's early start (web only): `public/mail-ahead.js` asks for the workspace's token and the
 * two lists the page opens on before the app has started, and leaves them on `window.__mailAhead` as promises. Here the
 * app takes each once, in place of asking, whether it has arrived or is still on its way.
 *
 * - **The token** goes into the console's grant cache (`agent/useConsoleGrant.ts`), for the session it was minted for and
 *   no other, and the app goes on under the same console instance: a second mint would cancel the first's token while the
 *   lists are being read with it.
 * - **The lists**, and the top chats' threads, are given only for that workspace, only after its token was taken by the same session, and only while
 *   the page is still opening. Later the same ask is a new question.
 *
 * Everything is held in this closure, never stored and never logged. Off the web, or where the script did not run, every
 * answer is `null` and the app asks as it always has.
 */

import { sessionOfToken } from "../../../auth/sessionOfToken";
import type { ConsoleGrant } from "../../../agent/consoleGrantCache";

/** An answer older than this is not the page opening any more. */
export const MAIL_AHEAD_MS = 20_000;
/** A token that is not here this long after it was asked for has stalled: the app asks for its own. It takes about a second. */
export const GRANT_STALLED_MS = 4_000;

type Answer = { status: number; body: unknown } | null;
interface Left {
  startedAt: number;
  instanceId: string;
  signedIn: Promise<unknown>;
  workspaceId: Promise<unknown>;
  grant: Promise<unknown>;
  inbox: Promise<unknown>;
  asks: Promise<unknown>;
  /** The top chats' threads in one read: `{ chats, answer }`. Null from a script that did not ask. */
  threads: Promise<unknown> | null;
}

export interface MailAhead {
  /** The console instance the token was asked for as, or undefined. */
  instanceId(): string | undefined;
  /** The token asked for ahead, once, when it is this session's and this workspace's. */
  grant(workspaceId: string, session: string | null): Promise<ConsoleGrant | null>;
  /** Whether this ask went out ahead and is not taken yet. */
  has(body: Readonly<Record<string, unknown>>): boolean;
  /** The answer to this ask of `/files/mail`, once. */
  answer(workspaceId: string, body: Readonly<Record<string, unknown>>): Promise<Answer>;
  /** When this workspace's lists were asked for, once one is taken: mail after that may be in neither the list nor a frame. */
  askedAt(workspaceId: string): number | null;
  /** Signed out: hand out nothing more, and hold nothing. */
  forget(): void;
}

/** Fields are read by name and never spread. Anything of another shape was not left by the script. */
function leftBy(value: unknown): Left | null {
  if (value === null || typeof value !== "object") return null;
  const { startedAt, instanceId, signedIn, workspaceId, grant, inbox, asks, threads } = value as Record<string, unknown>;
  const promises = [signedIn, workspaceId, grant, inbox, asks];
  if (typeof startedAt !== "number" || typeof instanceId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(instanceId)) return null;
  if (!promises.every((each) => each instanceof Promise)) return null;
  return { startedAt, instanceId, signedIn, workspaceId, grant, inbox, asks, threads: threads instanceof Promise ? threads : null } as Left;
}

function grantOf(value: unknown): ConsoleGrant | null {
  if (value === null || typeof value !== "object") return null;
  const { accessToken, expiresAt, scopes } = value as Record<string, unknown>;
  if (typeof accessToken !== "string" || accessToken === "" || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  if (!Array.isArray(scopes) || !scopes.every((scope) => typeof scope === "string")) return null;
  return { accessToken, expiresAt, scopes: [...scopes] };
}

const kindOf = (body: Readonly<Record<string, unknown>>): "inbox" | "asks" | "threads" | null => {
  const keys = Object.keys(body).length;
  if (body.ask === "threads" && Array.isArray(body.chats) && keys === 2) return "threads";
  if (body.ask === "asks" && keys === 1) return "asks";
  return body.ask === "chats" && body.view === "inbox" && keys === 2 ? "inbox" : null;
};

export function createMailAhead(host: { __mailAhead?: unknown }, now: () => number = Date.now): MailAhead {
  let left = leftBy(host.__mailAhead);
  // Off the page at once: only this closure can hand it out.
  if (host.__mailAhead !== undefined) host.__mailAhead = undefined;
  const instance = left?.instanceId;
  let grantLeft = left !== null;
  /** The workspace whose token was taken, which is whose lists may be. */
  let taken: string | null = null;
  const lists = new Map<string, Promise<unknown>>(left === null ? [] : [["inbox", left.inbox], ["asks", left.asks], ...(left.threads === null ? [] : [["threads", left.threads] as const])]);
  /** Whether a list was asked of it. Set before it lands: the live channel may come up first. */
  let given = false;
  const opening = () => left !== null && now() - left.startedAt < MAIL_AHEAD_MS;
  return {
    instanceId: () => instance,
    async grant(workspaceId, session) {
      const from = left;
      if (from === null || !grantLeft || !opening()) return null;
      const [jwt, of] = await Promise.all([from.signedIn, from.workspaceId]);
      if (!grantLeft || of !== workspaceId || session === null || sessionOfToken(typeof jwt === "string" ? jwt : null) !== session) return null;
      grantLeft = false;
      let late: ReturnType<typeof setTimeout> | undefined;
      const stalled = new Promise<null>((done) => (late = setTimeout(() => done(null), Math.max(0, from.startedAt + GRANT_STALLED_MS - now()))));
      const grant = grantOf(await Promise.race([from.grant, stalled]));
      clearTimeout(late);
      if (left === null) return null;
      if (grant === null) left = null;
      else taken = workspaceId;
      return grant;
    },
    has(body) {
      const kind = kindOf(body);
      return kind !== null && lists.has(kind) && opening();
    },
    async answer(workspaceId, body) {
      const kind = kindOf(body);
      const answer = kind === null ? undefined : lists.get(kind);
      if (kind === null || answer === undefined || taken !== workspaceId || !opening()) return null;
      lists.delete(kind);
      given = true;
      let value = (await answer) as { status?: unknown; body?: unknown } | null;
      if (kind === "threads") {
        // Only when every chat the page asks for was asked for early: the lists may have been read a moment apart.
        const early = value as { chats?: unknown; answer?: unknown } | null;
        const asked = Array.isArray(early?.chats) ? early.chats : [];
        value = (body.chats as unknown[]).every((chat) => asked.includes(chat)) ? (early?.answer as typeof value) : null;
      }
      // Anything but an answer is asked for again, with the page's own way of trying twice.
      return value?.status === 200 ? { status: 200, body: value.body } : null;
    },
    askedAt: (workspaceId) => (left !== null && given && taken === workspaceId && opening() ? left.startedAt : null),
    forget() {
      left = null;
      grantLeft = false;
      lists.clear();
    },
  };
}

let bound: MailAhead | null = null;
/** The one for this page. */
export function mailAhead(): MailAhead {
  bound ??= createMailAhead(globalThis as { __mailAhead?: unknown });
  return bound;
}
/** Tests only: the next use reads the page again. */
export function resetMailAheadForTests(): void {
  bound = null;
}

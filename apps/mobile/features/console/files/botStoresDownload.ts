/**
 * The chats this workspace's bots keep in stores of their own, in a whole-workspace Download as folders (SUPA-367;
 * `docs/decisions/app-and-console/one-kind-of-bot.md`): one JSON file a chat, `.context/bots/<name>-<id>/texts.json`,
 * the shape the person's own chat with Tex has (`ledgerDownload.ts`).
 *
 * The gateway hands them over (`POST /files/bot-stores`, `apps/mcp/src/live/botStoresRoute.js`) with the console grant
 * as a bearer, and decides whose: every bot's for the workspace's owner, their own bots' for anyone else. Anything that
 * could not be read to its end is `short`, so the notice says it is missing. `409 not_object` and no gateway address
 * mean there are no such stores, which is not short.
 */

import type { GrantRefresh } from "../../agent/consoleGrantCache";
import { collectChatLedger, type LedgerOutcome, type LedgerPage } from "./ledgerDownload";
import { objectFileOpUrl } from "./objectFileOps";

/** A page of fifty entries, each with a tool's result in it, on a slow link. */
export const BOT_STORES_TIMEOUT_MS = 30_000;
const NAME = /^[A-Za-z0-9_-]{1,64}$/;
/** The chat names a ledger keeps (`texStore/ledger.js`), less any that would climb out of its folder. */
const CHAT = /^[A-Za-z0-9_][A-Za-z0-9_.:@+=-]{0,127}$/;

export interface BotStoresTarget {
  signal?: AbortSignal;
  /** The gateway's origin; null when the endpoint is not a URL. */
  origin: string | null;
  /** The workspace's name without its `@`, when known. */
  slug?: string | null;
  /** A console grant's bearer for the workspace, a fresh one in place of a token the gateway just refused. */
  mint: (refresh: GrantRefresh) => Promise<string>;
}

export const botLedgerPath = (bot: string, name: string, chat: string) => `.context/bots/${NAME.test(name) ? `${name}-` : ""}${bot}/${chat}.json`;

type Body = Record<string, unknown>;

/** Every bot chat this person may take, each its own file; `short` when any could not be read whole. */
export async function collectBotStores(target: BotStoresTarget, fetchImpl: typeof fetch | undefined = globalThis.fetch): Promise<LedgerOutcome> {
  if (target.origin === null || typeof fetchImpl !== "function") return { entries: [], short: false };
  const ask = asker(target, fetchImpl);
  const entries: LedgerOutcome["entries"] = [];
  let short = false;
  try {
    const listed = await ask({});
    if (listed === null) return { entries, short };
    for (const { bot, name } of rowsOf(listed.bots)) {
      if (typeof bot !== "string" || !NAME.test(bot)) throw new Error("not a bot's store");
      try {
        const answer = await ask({ bot });
        for (const chat of Array.isArray(answer?.chats) ? answer.chats : missing()) {
          if (typeof chat !== "string" || !CHAT.test(chat)) throw new Error("not a chat");
          const read = await collectChatLedger(async (after) => pageOf(await ask({ bot, chat, ...(after === undefined ? {} : { after }) })), botLedgerPath(bot, String(name), chat));
          entries.push(...read.entries);
          short ||= read.short;
        }
      } catch {
        short = true;
      }
    }
  } catch {
    return { entries, short: true };
  }
  return { entries, short };
}

function missing(): never {
  throw new Error("an answer this build cannot read");
}

function rowsOf(value: unknown): Body[] {
  if (!Array.isArray(value) || !value.every((row) => row !== null && typeof row === "object")) return missing();
  return value as Body[];
}

function pageOf(body: Body | null): LedgerPage {
  if (body === null || !Array.isArray(body.lines) || !body.lines.every((line) => typeof line === "string")) return missing();
  if (body.manifest !== null && typeof body.manifest !== "string") return missing();
  if (body.next !== null && typeof body.next !== "number") return missing();
  return { manifest: body.manifest, lines: body.lines as string[], next: body.next };
}

/** One request at a time on one grant, minted again once when refused. Null for `409 not_object`; throws for anything else. */
function asker(target: BotStoresTarget, fetchImpl: typeof fetch) {
  let token: string | null = null;
  const send = async (body: Body, bearer: string) => {
    target.signal?.throwIfAborted();
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), BOT_STORES_TIMEOUT_MS);
    try {
      const response = await fetchImpl(objectFileOpUrl({ origin: target.origin, slug: target.slug ?? null }, "/files/bot-stores"), {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      return { status: response.status, body: (await response.json().catch(() => null)) as Body | null };
    } finally {
      clearTimeout(deadline);
    }
  };
  return async (body: Body): Promise<Body | null> => {
    target.signal?.throwIfAborted();
    token ??= await target.mint(false);
    let reply = await send(body, token);
    if (reply.status === 401) {
      target.signal?.throwIfAborted();
      token = await target.mint({ rejected: token });
      reply = await send(body, token);
    }
    if (reply.status === 409 && reply.body?.error === "not_object") return null;
    if (reply.status !== 200 || reply.body === null) throw new Error("the bots' chats could not be read");
    return reply.body;
  };
}

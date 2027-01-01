/**
 * Wiping a deleted workspace's `SearchStore` (`search:<workspaceId>`, SUPA-461, design.md section 2.6 R4).
 *
 * The SearchStore holds a second copy of the workspace's note text and its word, grep and meaning indexes. It is a
 * Durable Object only the gateway reaches, so this mints a short-lived ticket for this workspace and asks the
 * gateway's door (`apps/mcp/src/searchStoreDoor.js`) to run `ss.wipe` and report whether it is verified empty.
 * The answer is checked: only `wiped: true, empty: true` counts as done, and anything else throws so the caller
 * retries.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { hashToken } from "./crypto";
import { GATEWAY_SECRET_ENV_VAR, randomOpaqueToken } from "./gatewayAuth";
import { storageMoverOrigin } from "./storageMover";

/** Keep in step with `SEARCH_STORE_WIPE_PATH` in `apps/mcp/src/searchStoreDoor.js`. */
const SEARCH_STORE_WIPE_PATH = "/internal/search-store/wipe";
/** Keep in step with `TEXTS_ERASE_PATH` there: the Messages backup's index alone. */
const TEXTS_ERASE_PATH = "/internal/search-store/texts-erase";
/** Keep in step with `HISTORY_COPY_PATH` there. */
const HISTORY_COPY_PATH = "/internal/search-store/history-copy";
/** One call, as long as a Durable Object wipe may take. */
const CALL_TIMEOUT_MS = 30_000;

type Options = {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

/** What a successful wipe answers. */
export type SearchStoreWipeAnswer = { wiped: true; empty: true };

/** One call to the door for this workspace, under one ticket; `null` when this deployment cannot reach the gateway. */
function searchStoreDoor(ctx: ActionCtx, workspaceId: Id<"workspaces">, options: Options): ((path: string, body: unknown) => Promise<Record<string, unknown>>) | null {
  const env = options.env ?? process.env;
  const origin = storageMoverOrigin(env);
  const secret = env[GATEWAY_SECRET_ENV_VAR];
  if (origin === null || !secret) return null;
  const doFetch = options.fetchImpl ?? fetch;
  const ticketNow = async () => {
    const minted = randomOpaqueToken();
    await ctx.runMutation(internal.functions.texStoreTickets.mint, {
      hashedTicket: await hashToken(minted),
      workspaceId,
      owners: [`person:${workspaceId}`],
      now: Date.now(),
    });
    return minted;
  };
  let ticket: Promise<string> | null = null;
  return async (path, body) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    try {
      const response = await doFetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "x-search-ticket": await (ticket ??= ticketNow()),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "manual",
      });
      if (!response.ok) throw new Error("SEARCH_STORE_CALL_FAILED");
      return ((await response.json()) ?? {}) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * A function that wipes this workspace's SearchStore once and resolves only when it reports the copy verified empty,
 * or `null` when this deployment cannot reach the gateway (no SearchStore can be reached either).
 */
export function consoleSearchStoreWipe(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  options: Options = {},
  path: string = SEARCH_STORE_WIPE_PATH,
): (() => Promise<SearchStoreWipeAnswer>) | null {
  const ask = searchStoreDoor(ctx, workspaceId, options);
  if (ask === null) return null;
  return async () => {
    const body = await ask(path, {});
    if (body.wiped !== true || body.empty !== true) throw new Error("SEARCH_STORE_NOT_EMPTY");
    return { wiped: true, empty: true };
  };
}

/** Empties the index of a deleted Messages backup, on the same terms; `null` when no gateway can be reached. */
export function consoleTextsErase(ctx: ActionCtx, workspaceId: Id<"workspaces">, options: Options = {}): (() => Promise<SearchStoreWipeAnswer>) | null {
  return consoleSearchStoreWipe(ctx, workspaceId, options, TEXTS_ERASE_PATH);
}

/** Carries old replay lines out of the old search database for a while, and answers whether none are left. */
export function consoleHistoryCopy(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  searchIndex: { databaseId: string; accountId: string; apiToken: string },
  options: Options = {},
): (() => Promise<boolean>) | null {
  const ask = searchStoreDoor(ctx, workspaceId, options);
  return ask === null ? null : async () => (await ask(HISTORY_COPY_PATH, { searchIndex })).done === true;
}

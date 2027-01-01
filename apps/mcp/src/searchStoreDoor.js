/**
 * The control plane's door to a workspace's `SearchStore` (`search:<workspaceId>`, SUPA-461, design.md section 2.6 R4).
 *
 * `deleteWorkspaceCascade` reaches this to wipe the search copy of a deleted workspace's notes: its text copy, the
 * word, grep and meaning indexes, copied rules and cursor. That copy is a second place note text lives, and the Tex
 * wipe empties only Tex's tables, so workspace deletion needs this explicit wipe, retried until `SearchStore` is
 * verified empty (`apps/convex/functions/texStoreWipe.ts` `wipeWorkspace`).
 *
 * Two proofs, as for Tex's door: `Authorization: Bearer <GATEWAY_SECRET>`, and a ticket the control plane minted for this
 * workspace and its own person object. The object addressed is the ticket's workspace, never one the caller names. The
 * wipe runs even while the search split is off, because deleted text must never stay behind.
 */

import { copyOldHistory } from "./history/fromOldDatabase.js";
import { createControlPlane } from "./controlPlane.js";
import { json } from "./http/responses.js";
import { carriesGatewaySecret } from "./moves/mover.js";
import { readSearchIndexBinding } from "./search/d1/client.js";
import { searchStoreStub } from "./searchStore.js";
import { workspaceTablesClient } from "./workspaceTables.js";

export const SEARCH_STORE_WIPE_PATH = "/internal/search-store/wipe";

/** Empties the Messages backup's index alone, once an owner deleted the backup (`functions/messagesExport.ts`). */
export const TEXTS_ERASE_PATH = "/internal/search-store/texts-erase";

/**
 * Carries the replay's old lines out of one workspace's old search database (`history/fromOldDatabase.js`), for a
 * workspace nobody uses as much as any other (`apps/convex/functions/fastSearchProvision.ts`). Goes when they are all done.
 */
export const HISTORY_COPY_PATH = "/internal/search-store/history-copy";
/** How long one call carries lines before it answers that there are more. */
const COPY_MS = 15_000;

/**
 * The workspace a control plane call names: both proofs hold, or the answer that refuses it.
 * @returns {Promise<{workspaceId: string} | {refused: Response}>}
 */
async function provenWorkspace(request, env, controlPlane) {
  if (request.method !== "POST") return { refused: json({ error: "method_not_allowed" }, 405) };
  if (!(await carriesGatewaySecret(request, env))) return { refused: json({ error: "unauthorized" }, 401) };
  const ticket = request.headers.get("x-search-ticket") ?? "";
  if (ticket === "" || ticket.length > 256) return { refused: json({ error: "bad_request" }, 400) };
  let opened;
  try {
    opened = await (controlPlane ?? createControlPlane(env)).openTexStoreTicket(ticket);
  } catch {
    return { refused: json({ error: "control_plane_unavailable" }, 503) };
  }
  if (opened === null || typeof opened.workspaceId !== "string" || opened.workspaceId === "") return { refused: json({ error: "forbidden" }, 403) };
  if (!Array.isArray(opened.owners) || !opened.owners.includes(`person:${opened.workspaceId}`)) return { refused: json({ error: "forbidden" }, 403) };
  return { workspaceId: opened.workspaceId };
}

/**
 * @param {Request} request
 * @param {object} env
 * @param {{controlPlane?: {openTexStoreTicket: (ticket: string) => Promise<{workspaceId: string, owners: string[]}|null>}|null}} [deps]
 */
export async function handleSearchStoreWipe(request, env, { controlPlane = null } = {}) {
  const { workspaceId, refused } = await provenWorkspace(request, env, controlPlane);
  if (refused) return refused;
  const stub = searchStoreStub(env, workspaceId);
  // A missing binding says nothing about data written by an earlier deployment.
  if (stub === null) return json({ ok: false, empty: false }, 503);
  let answer;
  let tables;
  try {
    const response = await stub.fetch(
      new Request("https://search-store.internal/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "ss.wipe", workspaceId }),
      }),
    );
    if (!response.ok) return json({ ok: false, empty: false }, 502);
    answer = await response.json();
    // The workspace's derived tables beside it: its texts and its history (`workspaceTables.js`).
    tables = await workspaceTablesClient(env, workspaceId).wipe();
  } catch {
    return json({ ok: false, empty: false }, 502);
  }
  if (answer?.wiped !== true || answer?.empty !== true || tables.empty !== true) return json({ ok: false, empty: false }, 502);
  return json({ ok: true, wiped: true, empty: true });
}

/** `TEXTS_ERASE_PATH`, under the same two proofs. */
export async function handleTextsErase(request, env, { controlPlane = null } = {}) {
  const { workspaceId, refused } = await provenWorkspace(request, env, controlPlane);
  if (refused) return refused;
  const tables = workspaceTablesClient(env, workspaceId);
  if (tables === null) return json({ ok: false, empty: false }, 503);
  try {
    const { empty } = await tables.eraseTexts();
    return empty === true ? json({ ok: true, wiped: true, empty: true }) : json({ ok: false, empty: false }, 502);
  } catch {
    return json({ ok: false, empty: false }, 502);
  }
}

/** `HISTORY_COPY_PATH`, under the same two proofs: `{done}`, or an error for the control plane to ask again later. */
export async function handleHistoryCopy(request, env, { controlPlane = null, now = Date.now } = {}) {
  const { workspaceId, refused } = await provenWorkspace(request, env, controlPlane);
  if (refused) return refused;
  const searchIndex = readSearchIndexBinding(await request.json().catch(() => null));
  if (searchIndex === null) return json({ error: "bad_request" }, 400);
  const tables = workspaceTablesClient(env, workspaceId);
  if (tables === null) return json({ ok: false }, 503);
  const until = now() + COPY_MS;
  try {
    return json({ ok: true, done: await copyOldHistory({ searchIndex }, tables, { budget: { take: () => now() < until } }) });
  } catch {
    return json({ ok: false }, 502);
  }
}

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

import { createControlPlane } from "./controlPlane.js";
import { json } from "./http/responses.js";
import { carriesGatewaySecret } from "./moves/mover.js";
import { searchStoreStub } from "./searchStore.js";

export const SEARCH_STORE_WIPE_PATH = "/internal/search-store/wipe";

/**
 * @param {Request} request
 * @param {object} env
 * @param {{controlPlane?: {openTexStoreTicket: (ticket: string) => Promise<{workspaceId: string, owners: string[]}|null>}|null}} [deps]
 */
export async function handleSearchStoreWipe(request, env, { controlPlane = null } = {}) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!(await carriesGatewaySecret(request, env))) return json({ error: "unauthorized" }, 401);
  const ticket = request.headers.get("x-search-ticket") ?? "";
  if (ticket === "" || ticket.length > 256) return json({ error: "bad_request" }, 400);
  let opened;
  try {
    opened = await (controlPlane ?? createControlPlane(env)).openTexStoreTicket(ticket);
  } catch {
    return json({ error: "control_plane_unavailable" }, 503);
  }
  if (opened === null || typeof opened.workspaceId !== "string" || opened.workspaceId === "") return json({ error: "forbidden" }, 403);
  if (!Array.isArray(opened.owners) || !opened.owners.includes(`person:${opened.workspaceId}`)) return json({ error: "forbidden" }, 403);
  const stub = searchStoreStub(env, opened.workspaceId);
  // A deployment without the binding has no SearchStore object, so no copy exists.
  if (stub === null) return json({ ok: true, wiped: true, empty: true, absent: true });
  let answer;
  try {
    const response = await stub.fetch(
      new Request("https://search-store.internal/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "ss.wipe", workspaceId: opened.workspaceId }),
      }),
    );
    if (!response.ok) return json({ ok: false, empty: false }, 502);
    answer = await response.json();
  } catch {
    return json({ ok: false, empty: false }, 502);
  }
  if (answer?.wiped !== true || answer?.empty !== true) return json({ ok: false, empty: false }, 502);
  return json({ ok: true, wiped: true, empty: true });
}

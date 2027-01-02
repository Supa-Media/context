/**
 * The control plane's door to a workspace object: `POST /internal/workspace-store`
 * (the copy and compare actions, Download as folders). The same two proofs as
 * Tex's door (`texStore/door.js`): the gateway secret, and a ticket the control
 * plane minted minutes ago for one workspace. The object opened is the
 * ticket's workspace, never one the caller names, and a `ws.*` call's body is
 * rewritten to name that workspace, so a ticket for one workspace cannot pin
 * or reach another's object.
 */

import { TICKET_MAX_LENGTH } from "../texStore/signedTicket.js";
import { createControlPlane } from "../controlPlane.js";
import { json, RETRY_AFTER } from "../http/responses.js";
import { carriesGatewaySecret } from "../moves/mover.js";
import { workspaceStub } from "./api.js";
import { restartSafeStub } from "./restartRetry.js";
import { mcpEntry } from "../mcp/mcpEntryPoint.js";
import { DECISION_OPS } from "./decisionLedger.js";
import { BOT_SPEND_OPS } from "./botSpend.js";
import { BINDING_OPS } from "./bindingRows.js";
import { ACCESS_OPS } from "./access.js";
import { TEXTING_OPS } from "./personTexting.js";
import { ACTIVITY_LATEST_OP, ACTIVITY_SEEN_OP } from "./activityNews.js";
import { SHARE_LINK_OPS } from "./shareLinks.js";
import { SHARE_OPEN_OPS } from "./shareLinkOpens.js";
import { SITE_OPS } from "./serveSite.js";
import { SHARE_INDEX_OPS } from "./shareTokens.js";
import { GRANT_INBOX_OPS } from "./grantInbox.js";
import { MAC_OPS } from "./macSockets.js";
import { MACHINE_OPS } from "./serveMachines.js";
import { SEARCH_SPLIT_OPS } from "./searchOutbox.js";
import { countDoorCall, meterDoorResponse } from "../observability/callCounts.js";

export const WORKSPACE_STORE_PATH = "/internal/workspace-store";
const CALL = "x-tex-call";
/**
 * The gateway's own calls, never the control plane's: `ws.open` answers a member's rules and the sealed binding,
 * and `ws.binding.put` keeps one (`bindingRows.js`). The control plane only ever clears it. `person.texting.open`
 * opens a text's session by its phone; the control plane opens one only for the person themselves (`personTexting.js` `openFor`).
 */
// Asking the person's own Mac (`macSockets.js`) is the gateway's, behind the check on the person's own session.
// A bot's spend (`botSpend.js`) is counted by the gateway, from the run's own grant. What each project used names private
// projects too, which the gateway's sync takes out (`data/sync/runServer.js`).
// An old share link's index (`shareIndex.js`) is written by the workspace object itself, never through the door, as is a person's
// inbox of grants (`grantInbox.js`), which their own object reads. So is when a workspace last had news (`activityNews.js`).
// A share link's changes and opens name a person, whom only the gateway has signed in; what a form, a website and a page's cover ask of
// links names nobody, and is the control plane's too (`shareLinkOpens.js`). A website's visitors are the same (`serveSite.js`).
// Search split ops (`searchOutbox.js`, `searchAuthorize.js`) are gateway-only: `ws.search.read` returns raw note text without judging a reader.
const GATEWAY_ONLY = new Set([BINDING_OPS.OPEN, BINDING_OPS.PUT, TEXTING_OPS.OPEN, SHARE_INDEX_OPS.SET, SHARE_INDEX_OPS.GET, ...Object.values(SHARE_LINK_OPS), SHARE_OPEN_OPS.OPEN, SHARE_OPEN_OPS.CARD, ...Object.values(SITE_OPS), ACTIVITY_LATEST_OP, ACTIVITY_SEEN_OP, ...Object.values(GRANT_INBOX_OPS), ...Object.values(DECISION_OPS), ...Object.values(BOT_SPEND_OPS), ...Object.values(MAC_OPS), ...Object.values(SEARCH_SPLIT_OPS), MACHINE_OPS.PROJECT_DAYS]);

function opOf(call) {
  try {
    return JSON.parse(decodeURIComponent(call))?.op ?? null;
  } catch {
    return null;
  }
}

/**
 * @param {Request} request
 * @param {object} env
 * @param {{controlPlane?: {openTexStoreTicket: (ticket: string) => Promise<{workspaceId: string, owners: string[]}|null>}|null}} [deps]
 */
export async function handleWorkspaceStoreDoor(request, env, deps = {}) {
  // Every door call is one `mcp_entry` point under "door": its op, its workspace, how long the ticket check and
  // the object took, so the control plane's background traffic can be read by op instead of guessed at.
  const door = mcpEntry(env, { surface: "door" });
  // Which control-plane caller this is, by its own fixed label, counted per op with the bytes each way
  // (`observability/callCounts.js`): set once the ticket has opened a workspace, written once per call.
  const meter = { counted: null };
  let response;
  try {
    response = await serveDoor(request, env, deps, door, meter);
  } catch (error) {
    if (meter.counted !== null) count(meter.counted, 0);
    throw error;
  }
  if (meter.counted !== null) {
    const counted = meter.counted;
    try {
      response = meterDoorResponse(response, (bytes) => count(counted, bytes));
    } catch {
      // Metering never fails a call: the answer goes back as the object gave it, uncounted.
    }
  }
  return door.done(response);

  function count({ workspaceId, op, caller, requestBytes }, responseBytes) {
    countDoorCall(env, workspaceId, op, caller, requestBytes, responseBytes);
  }
}

async function serveDoor(request, env, { controlPlane = null } = {}, door, meter) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!(await carriesGatewaySecret(request, env))) return json({ error: "unauthorized" }, 401);
  const ticket = request.headers.get("x-workspace-ticket") ?? "";
  const call = request.headers.get(CALL);
  const op = call ? opOf(call) : null;
  if (ticket === "" || ticket.length > TICKET_MAX_LENGTH || typeof op !== "string") return json({ error: "bad_request" }, 400);
  if (GATEWAY_ONLY.has(op)) return json({ error: "forbidden" }, 403);
  door.call = op.replace(/[^A-Za-z0-9_.:-]/g, "");
  let opened;
  try {
    opened = await door.step("ticket", () => (controlPlane ?? createControlPlane(env)).openTexStoreTicket(ticket));
  } catch {
    return json({ error: "control_plane_unavailable" }, 503);
  }
  if (opened === null || typeof opened.workspaceId !== "string" || opened.workspaceId === "") return json({ error: "forbidden" }, 403);
  door.workspace = opened.workspaceId;
  meter.counted = { workspaceId: opened.workspaceId, op, caller: request.headers.get("x-door-caller"), requestBytes: 0 };
  // The request's bytes as the caller sent them, before a `ws.*` call's rewrite names the workspace.
  let body = await request.arrayBuffer();
  meter.counted.requestBytes = body.byteLength;
  // A read, or a write carrying an etag, caught by a deploy's restart is asked once more (`restartRetry.js`).
  const stub = restartSafeStub(() => workspaceStub(env, opened.workspaceId), env);
  if (stub === null) return json({ error: "workspace_store_unavailable" }, 503);
  if (op.startsWith("ws.")) {
    let fields;
    try {
      fields = JSON.parse(new TextDecoder().decode(body) || "{}");
    } catch {
      return json({ error: "bad_request" }, 400);
    }
    body = new TextEncoder().encode(JSON.stringify({ ...fields, workspaceId: opened.workspaceId }));
  } else if (op === ACCESS_OPS.SESSION) {
    // A session's store open (`sessionOpen.js`) is `ws.open`'s answer, the gateway's own: never through the door.
    let fields;
    try {
      fields = JSON.parse(new TextDecoder().decode(body) || "{}");
    } catch {
      return json({ error: "bad_request" }, 400);
    }
    if (fields?.open !== undefined) return json({ error: "forbidden" }, 403);
  }
  try {
    // The op's name alone after the path, for the log of heavy calls, which reads no header (`infra/workspace-store/heavy-calls`).
    return await door.step("object", () => stub.fetch(new Request(`https://workspace-store.internal/door?op=${encodeURIComponent(door.call)}`, { method: "POST", headers: { [CALL]: call }, body })));
  } catch (error) {
    // The object did not answer: queued past its limit at a busy hour ("Durable Object is overloaded"), reset under
    // the call by a deploy, or thrown. Until 2026-12-09 that escaped as the Worker's own "unhandled Error" (about
    // 2,000 a day, in the same hours as the overload). The control plane still sees a failed call (503, which its
    // client throws on, as before); here it is one line saying which kind, by op, and never a path or a word.
    console.log(JSON.stringify({ event: "door_object_failed", workspaceId: opened.workspaceId, op: door.call, kind: objectFailureKind(error) }));
    return json({ error: "workspace_store_unavailable" }, 503, RETRY_AFTER);
  }
}

/** Which way a workspace object's call failed, as a short code: never the error's own words, which may carry a path. */
export function objectFailureKind(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (/overloaded/i.test(message)) return "overloaded";
  if (/reset|code was updated|broken/i.test(message)) return "reset";
  if (/exceeded|memory|cpu/i.test(message)) return "limit";
  return "other";
}

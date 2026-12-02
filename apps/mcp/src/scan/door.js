/**
 * The splice scan's door: `POST /internal/scan/spliced`, called by the control plane only
 * (`apps/convex/functions/splicedScan.ts`), for one page of one workspace's notes.
 *
 * A one-time, audited, counts-only scan of every workspace for notes the Dec 1 merge spliced (Steve Jobs, 2026-12-02;
 * Reviewer's security review the same night). Two proofs, as the mover's door:
 *
 * 1. `Authorization: Bearer <GATEWAY_SECRET>`, compared as digests;
 * 2. a single-use scan ticket, minutes long, in the body and nowhere else. It is spent at `/gateway/scan/open`, which
 *    answers the workspace, its binding, its managed key and the page's sealed cursor. A mover or Tex ticket opens
 *    nothing there, and a scan ticket opens nothing at their doors.
 *
 * The workspace is the spent ticket's, never one the caller names, and the binding must name that same workspace.
 * Notes are read through `readOnlyNotes.js`, which cannot write. The answer is fixed keys of non-negative integers
 * (`splicedCounts.js`) and a sealed cursor (`cursorSeal.js`); a failure is one of a closed set of codes. Nothing here
 * logs: no line, no analytics row, nothing naming the workspace, a key or a word of a note.
 */

import { createControlPlane } from "../controlPlane.js";
import { json } from "../http/responses.js";
import { carriesGatewaySecret } from "../moves/mover.js";
import { openCursor, sealCursor } from "./cursorSeal.js";
import { readOnlyNotes } from "./readOnlyNotes.js";
import { SCAN_SCOPES, countNote, emptyCounts } from "./splicedCounts.js";

export const SPLICED_SCAN_PATH = "/internal/scan/spliced";

/** Every failure the door answers. A code only, never built from a key, a line or provider text. */
export const SCAN_FAILURES = Object.freeze(["STALE", "UNAVAILABLE", "MISMATCH", "BAD_CURSOR", "SCAN_FAILED"]);

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;

async function ticketOf(request) {
  try {
    const body = await request.json();
    const ticket = body && typeof body === "object" && !Array.isArray(body) ? body.ticket : null;
    return typeof ticket === "string" && ticket.length > 0 && ticket.length <= 256 ? ticket : null;
  } catch {
    return null;
  }
}

/** The spent ticket's answer, in exactly the shape the scan needs, or `null`. */
function readOpened(opened) {
  if (!opened || typeof opened !== "object") return null;
  const { workspaceId, binding, managedEncryption, cursor, scope } = opened;
  // The scope is the spent ticket's: a request body never carries one.
  if (!SCAN_SCOPES.includes(scope)) return null;
  if (typeof workspaceId !== "string" || !WORKSPACE_ID.test(workspaceId)) return null;
  if (!binding || typeof binding !== "object") return null;
  if (managedEncryption !== null && managedEncryption !== undefined) {
    if (typeof managedEncryption !== "object" || typeof managedEncryption.current !== "string" ||
        !managedEncryption.keys || typeof managedEncryption.keys[managedEncryption.current] !== "string") return null;
  }
  if (cursor !== null && cursor !== undefined && typeof cursor !== "string") return null;
  return { workspaceId, binding, managedEncryption: managedEncryption ?? null, cursor: cursor ?? null, scope };
}

const failed = (error) => json({ ok: false, error });

/**
 * @param {Request} request
 * @param {object} env
 * @param {{controlPlane?: {openScanTicket(ticket: string): Promise<object|null>}, buildStore?: Function, objectBodies?: Function}} [deps]
 */
export async function handleSplicedScan(request, env, deps = {}) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!(await carriesGatewaySecret(request, env))) return json({ error: "unauthorized" }, 401);
  const ticket = await ticketOf(request);
  if (ticket === null) return json({ error: "bad_request" }, 400);

  let opened;
  try {
    opened = await (deps.controlPlane ?? createControlPlane(env)).openScanTicket(ticket);
  } catch {
    return failed("UNAVAILABLE");
  }
  if (opened === null) return failed("STALE");
  const page = readOpened(opened);
  if (page === null) return failed("SCAN_FAILED");
  // The binding answers for the ticket's workspace and no other, before any store is built from it.
  if (page.binding.workspaceId !== page.workspaceId) return failed("MISMATCH");

  let cursor = null;
  if (page.cursor !== null) {
    cursor = await openCursor(env.GATEWAY_SECRET, page.workspaceId, page.cursor);
    if (cursor === null) return failed("BAD_CURSOR");
  }
  try {
    const notes = readOnlyNotes(page, env, deps);
    const { texts, next } = await notes.page(cursor);
    const counts = emptyCounts();
    for (const text of texts) countNote(counts, text, page.scope);
    return json({ ok: true, counts, cursor: next === null ? null : await sealCursor(env.GATEWAY_SECRET, page.workspaceId, next) });
  } catch (error) {
    return failed(error instanceof Error && error.message === "UNAVAILABLE" ? "UNAVAILABLE" : "SCAN_FAILED");
  }
}

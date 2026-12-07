/**
 * `/files/proposals` — the app's side of agent proposals (`proposals/fieldProposals.js`): what waits on a folder's projects,
 * and a person's Approve or Decline.
 *
 * First-party only, as `/approvals` is: the caller must be the console's own client (`context_console`, minted by the
 * control plane for a signed-in person and never registrable), so no AI client's token reaches a yes. And the person
 * must be able to edit the note: a session with write scope and an owner's or editor's role in this workspace, that
 * can see the note. A share link is never a session here, so a person whose only access is a link cannot answer one.
 *
 *  - `POST /files/proposals` with `{ folder }` → `{ proposals: [...] }`, the pending ones under that folder the person can
 *    see (a note held back from them is left out, as it is from the listing).
 *  - `POST /files/proposals` with `{ export: true }` → `{ proposals: [...] }`, every record the person can see, waiting
 *    or answered, whole: Download as folders writes them to `.context/proposals/fields.json` (non-negotiable #1).
 *  - `POST /files/proposals` with `{ id, action: "approve" | "decline", reason? }` → `{ status, proposal }`. Approve marks it
 *    answered: the app then writes the field through its ordinary path, with its `ranked-by` stamps and Undo, so the
 *    note changes the way a person's change always has. Decline keeps the reason and tells the agent by mail on the
 *    note, when the write was shown as a bot.
 */

import { actorFor, contextsFor } from "../context/identity.js";
import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { effectiveScopes } from "../../../../packages/shared/src/texContract/scopeClamp.cjs";
import { normalizePath } from "../notes/paths.js";
import { toolMailNote } from "../tools/notes/mail.js";
import { CONSOLE_CLIENT_ID, listProposals, settleProposal, shownProposal } from "../proposals/fieldProposals.js";
import { json } from "./responses.js";

export const PROPOSALS_PATH = "/files/proposals";

const shownValue = (value) => (value === null ? "none" : Array.isArray(value) ? value.join(", ") : value);

/** Tells the agent its proposal was declined, on the note's own mail; false when it cannot be told there. */
async function mailDecline(store, session, rules, overrides, record) {
  const to = record.proposer?.bot;
  if (typeof to !== "string" || to === "") return false;
  const text =
    `Declined your proposal ${record.id}: ${record.field} ${shownValue(record.value)} on this project` +
    (typeof record.reason === "string" && record.reason !== "" ? `. Reason: ${record.reason}` : "") +
    `. It stays ${shownValue(record.from)}.`;
  try {
    const sent = await toolMailNote(store, session.scope, rules, overrides, { path: record.path, mail: { text, to } });
    return sent?.isError !== true;
  } catch {
    return false;
  }
}

/** Whether this session may edit notes here: write scope, and write still there once its role clamps the grant. */
function mayEdit(session) {
  if (!hasScope(session, SCOPE_WRITE)) return false;
  const granted = session?.grantScopes ?? session?.scopes ?? [];
  return effectiveScopes(granted, session?.role).includes(SCOPE_WRITE);
}

export async function handleProposals(request, store, session) {
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) {
    return json({ error: "forbidden", error_description: "Only a person answers a proposal, in the Context app." }, 403);
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_request", error_description: "Expected a JSON body." }, 400);
  }
  store.actor = actorFor(session);
  store.contexts = contextsFor(session);
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const { rules, overrides } = privacy;
  const sees = (path) => canSee(path, session.scope, rules, overrides, session.grantedGroups);

  if (body?.export === true) {
    const all = await listProposals(store);
    return json({ proposals: all.filter((record) => sees(record.path)) });
  }

  if (typeof body?.folder === "string") {
    const folder = normalizePath(body.folder) ?? "";
    const pending = await listProposals(store, { folder: folder === "" ? null : folder, state: "pending" });
    return json({ proposals: pending.filter((record) => sees(record.path)).map(shownProposal) });
  }

  const id = typeof body?.id === "string" ? body.id : "";
  const action = body?.action === "approve" || body?.action === "decline" ? body.action : null;
  if (id === "" || action === null) return json({ error: "invalid_request", error_description: "Pass folder, or id and action: approve or decline." }, 400);
  // Answering is editing the note, decided as `/files/write` decides a save: write scope, and a role that can edit
  // (owner or editor). The role is checked again here, on the grant's own scopes, so a session whose scopes were not
  // clamped still leaves a view-only member or a guest out, whatever the app shows.
  if (!mayEdit(session)) return json({ error: "forbidden" }, 403);
  const [found] = (await listProposals(store)).filter((record) => record.id === id);
  // Held back and missing answer alike, so an id says nothing about a note the person cannot see.
  if (found === undefined || !sees(found.path)) return json({ error: "not_found" }, 404);
  const settled = await settleProposal(store, id, {
    action,
    reason: typeof body.reason === "string" ? body.reason : null,
    person: { userId: session.actorUserId, clientId: session.actorClientId },
  });
  if (!settled.ok) {
    if (settled.why === "settled") return json({ status: "already_answered", proposal: shownProposal(settled.record) }, 409);
    if (settled.why === "conflict") return json({ error: "conflict" }, 409);
    if (settled.why === "not_person") return json({ error: "forbidden" }, 403);
    return json({ error: "not_found" }, 404);
  }
  const mailed = action === "decline" ? await mailDecline(store, session, rules, overrides, settled.record) : false;
  return json({ status: settled.record.state, proposal: shownProposal(settled.record), ...(action === "decline" ? { mailed } : {}) });
}

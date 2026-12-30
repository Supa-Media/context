/**
 * A NOTE RUN'S TURN: how a run of Tex in a note's comments may write on the app's own grant
 * (`http/noteRunDoor.js`; Dev2, 2026-12-30: Tex in comments does what Tex in chat can;
 * `docs/decisions/texting-assistant/tex-service.md`, "Tex in a note acts").
 *
 * Tex's Worker runs a note run on the console's grant, which only reads over Tex's door
 * (`http/texMcpReadOnly.js`). The one exception is a turn Context opened itself, here, when the person sent the ask
 * from the app:
 *
 *   - It is an egress turn like any other (`texTurn.js`), bound to that grant, its person and its workspace. Its
 *     words are the ask as Context read it off the person's own request, so the sharing judge reads those and nothing
 *     the model, the note or the thread says.
 *   - `noteRun` on the record is when its writes end. Only this file sets it; `tex_turn` op `open`, which Tex's
 *     Worker can call, never does, so a try from the AI tab on the same grant still only reads.
 *   - Its name is random and handed to Tex's Worker alone. A name Tex makes up, one past its window, one of another
 *     grant, or a call marked an own run opens nothing.
 *
 * A call of it is made as Tex in a note, never as the app (`noteRunSession`): the audit trail, note mail, decisions
 * and approvals all say Tex.
 *
 * What it does not lift: every gate a call meets after the read-only rule (the person's role in the workspace, the
 * sharing judge, the hold on a step nobody can take back, which waits for their yes in the app).
 */

import { newLedger, recordRead } from "../privacy/egress.js";
import { NOTE_RUN_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { keyOf, marksOf, ownerOf, readRecord, sameOwner, turnMetaOf, TURN_TTL_MS } from "./texTurn.js";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`), whose grant a note run is on. */
const CONSOLE_CLIENT_ID = "context_console";

/** What the change log and an approval call it. Not a texting client's name: its asks are answered in the app (`askedByText`). */
export const NOTE_RUN_CLIENT_NAME = "Tex in a note";

/** How long after the ask a note run may write. A run takes a few minutes at most. */
export const NOTE_RUN_WRITES_MS = 15 * 60_000;

/**
 * Open a note run's turn with the person's ask as its words; its name, or null when it could not be kept (the run
 * then only reads). `read` is the note the run is handed (`{ path, note }`): one holding an outsider's words marks the
 * turn as a read of it in the turn would (`recordRead`).
 */
export async function openNoteRunTurn(store, session, ask, read, { now = Date.now() } = {}) {
  const owner = ownerOf(session);
  if (owner === null || typeof ask !== "string" || ask === "" || typeof store?.put !== "function") return null;
  const turn = `nr${[...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const ledger = newLedger();
  recordRead(ledger, { name: "read_note", args: { path: read.path }, result: { content: [{ type: "text", text: read.note }] } });
  const record = { v: 1, owner, expires: now + TURN_TTL_MS, complete: false, ledger: marksOf(ledger), words: { text: ask }, noteRun: now + NOTE_RUN_WRITES_MS };
  try {
    return (await store.put(keyOf(turn), JSON.stringify(record), { onlyIf: { absent: true } })) === null ? null : turn;
  } catch {
    return null;
  }
}

/**
 * Who a call is made as: `session`, or, for a call of a live note run (`noteRunMayWrite`), a copy of it that is Tex in
 * a note (`NOTE_RUN_CLIENT_ID`) rather than the app. On the app's own client a line of note mail is signed with the
 * person's handle, a decision is their hand and a save counts as their typing, so a run left on it would speak as
 * them, on words that may have come from a page or another person's note. The grant, the person and what they may reach
 * are unchanged.
 */
export async function noteRunSession(store, session, meta) {
  if (!(await noteRunMayWrite(store, session, meta))) return session;
  const acting = Object.create(Object.getPrototypeOf(session), Object.getOwnPropertyDescriptors(session));
  return Object.assign(acting, { actorClientId: NOTE_RUN_CLIENT_ID, actorClientName: NOTE_RUN_CLIENT_NAME });
}

/** Whether `meta` names a live note run of this session's own that may still write. False on any doubt. */
export async function noteRunMayWrite(store, session, meta, { now = Date.now() } = {}) {
  const { turn, ownRun, named, valid } = turnMetaOf(meta);
  const owner = ownerOf(session);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID || !named || !valid || ownRun || owner === null) return false;
  try {
    const { record } = await readRecord(store, keyOf(turn));
    return record !== null && record.broken !== true && sameOwner(record.owner, owner) && record.complete !== true && Number(record.expires) > now && Number(record.noteRun) > now;
  } catch {
    return false;
  }
}

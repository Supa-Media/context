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
 * What it does not lift: every gate a call meets after the read-only rule (the person's role in the workspace, the
 * sharing judge, the hold on a step nobody can take back, which waits for their yes in the app).
 */

import { newLedger, recordRead } from "../privacy/egress.js";
import { keyOf, marksOf, ownerOf, readRecord, sameOwner, turnMetaOf, TURN_TTL_MS } from "./texTurn.js";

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

/** Whether `meta` names a live note run of this session's own that may still write. False on any doubt. */
export async function noteRunMayWrite(store, session, meta, { now = Date.now() } = {}) {
  const { turn, ownRun, named, valid } = turnMetaOf(meta);
  const owner = ownerOf(session);
  if (!named || !valid || ownRun || owner === null) return false;
  try {
    const { record } = await readRecord(store, keyOf(turn));
    return record !== null && record.broken !== true && sameOwner(record.owner, owner) && record.complete !== true && Number(record.expires) > now && Number(record.noteRun) > now;
  } catch {
    return false;
  }
}

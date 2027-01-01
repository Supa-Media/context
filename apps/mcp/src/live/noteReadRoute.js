/**
 * `POST /files/read`: the app opening a note to edit it, read inside the note's workspace object in one call
 * (`workspaceStore/collabRead.js`), with no control plane on the way.
 *
 * Until 2026-11-11 the app opened every note through the control plane's `files.readNote`, which ran its own copy of
 * the editing-history engine against the workspace object, one storage call at a time over the network, while the
 * gateway saved the person's typing into the same history with another copy. When the two met, the control plane's
 * read gave up ("This note cannot be opened safely for collaborative editing right now") and the app closed the note
 * the person was typing in (Dev2, 2026-11-11). Read here, the engine runs once, inside the object, which takes one
 * call at a time, so a read and a save cannot interleave.
 *
 * What the object's one call does not answer is read from the request's own store (`storedNoteRead.js`): a sheet or
 * another file opened as text, a Tex note, a renamed note's old address, a workspace whose object does not serve it
 * yet. No read goes to the control plane (SUPA-93, 2026-12-31). A name with no note this reader may open is 404
 * `not_found`, the same whether the note is missing or held back.
 *
 * Who may read is judged here by the session's own scope and names, as `/collaboration` judges them, and the object is
 * asked only once the reader has passed: a private note's words never leave the object for somebody who may not read
 * them. A password-encrypted note is answered as its ciphertext, read-only, as the control plane answers it.
 */

import { canSee, effectiveVisibility, isPlumbing, visibilityOf } from "../privacy/engine.js";
import { isEncryptedNote } from "../encryption/format.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { countPersonOpen } from "../search/opens.js";
import { countPersonMailRead } from "../mail/reads.js";
import { personalNameFor } from "../context/identity.js";
import { jobHome } from "./jobHome.js";
import { readStoredNote, storedView } from "./storedNoteRead.js";
import { isSheetPath } from "../../../../packages/shared/src/fileKinds.cjs";

export const NOTE_READ_PATH = "/files/read";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;


async function readBody(request) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/**
 * Serves one open for `session` on `store`, the request's own store (`objectReading` names the workspace's object
 * and its home; the id layer's `oneRead` view looks the name up once).
 */
export async function handleNoteRead(request, store, session, { onRead = () => {} } = {}) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null || Object.keys(body).some((key) => key !== "path" && key !== "peek" && key !== "background")) return json({ error: "invalid_request" }, 400);
  if (body.peek !== undefined && body.peek !== true) return json({ error: "invalid_request" }, 400);
  // A look at the words for a folder page's description (`peek`): no editing history is started for it, and it is
  // not counted as an open, since nobody opened the note.
  const peek = body.peek === true;
  // A queued edit or a folder cell needs the live document version, but nobody opened the note.
  if (body.background !== undefined && (body.background !== true || peek)) return json({ error: "invalid_request" }, 400);
  const opened = !peek && body.background !== true;
  const path = typeof body.path === "string" && body.path.length <= MAX_PATH && !body.path.includes("\0") ? normalizePath(body.path) : null;
  if (!path || isPlumbing(path)) return json({ error: "invalid_path" }, 400);
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  let read = await readAnyNote({ store, session, privacy, path, peek });
  if (read.outcome === "missing") {
    const home = await jobHome(store, path);
    if (home === null) return json({ error: "unavailable" }, 503);
    if (home !== path) read = await readAnyNote({ store, session, privacy, path: home, peek });
  }
  if (read.outcome === "missing") return json({ error: "not_found" }, 404);
  if (read.outcome === "too_large") return json({ error: "too_large" }, 413);
  if (read.outcome !== "read") return json({ error: "unavailable" }, 503);
  // One open by this person, for search to rank by (`search/opens.js`).
  if (opened) countPersonOpen(store, read.note.path);
  // And, for a note with mail, this person's read receipt (`mail/reads.js`).
  if (opened) countPersonMailRead(store, read.note.path, { userId: session.actorUserId, name: personalNameFor(session), text: read.markdownText });
  if (!peek) onRead(store, read.note.path);
  return json(read.note);
}

/** The object's one call where it answers, else the request's own store. */
async function readAnyNote({ store, session, privacy, path, peek }) {
  const sheet = isSheetPath(path);
  const view = path.endsWith(".md") || (peek && sheet) ? objectReadView(store) : null;
  if (view !== null) {
    const read = await readOneInObject({ view, session, privacy, path, start: !peek, plain: sheet });
    if (read.outcome !== "not_served") return read;
  }
  return await readStoredNote({ view: view ?? storedView(store), session, privacy, path, start: !peek, follow: true });
}

/**
 * The view a read inside the workspace's object goes through (the id layer's `oneRead`, which looks a name up once),
 * or `null` where this request's store cannot answer one: not object home, or no such view.
 */
export function objectReadView(store) {
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object") return null;
  const view = typeof store.oneRead === "function" ? store.oneRead(store) : store;
  return typeof view.readInObject === "function" && typeof view.noteAt === "function" ? view : null;
}

/**
 * One note read for `session` inside the object, judged here first: `canSee` over the held rules, then the row looked
 * up for every reader so a held-back note costs what a missing one costs, and only then the object asked for its
 * words. `{outcome: "read", note, markdownText}`, `{outcome: "not_served"}` (`storedNoteRead.js` answers it, as for a
 * note this reader may not open, a Tex note, or a row gone on the way), or `{outcome: "unavailable"}` (the engine
 * could not give the history's text just now). Shared by `/files/read` and `/files/read-many`.
 *
 * `plain` answers the Markdown as stored, with no editing history read into it: what a folder List and the offline
 * copy's retry read (`files.readNotes` with `plain`).
 */
export async function readOneInObject({ view, session, privacy, path, start = false, plain = false }) {
  const { rules, overrides } = privacy;
  const seen = canSee(path, session.scope, rules, overrides, session.grantedGroups);
  let row;
  try {
    row = await view.noteAt(path);
  } catch {
    // The object could not be asked: nothing is known about the note, and the app drops its copy of a missing one.
    return { outcome: "unavailable" };
  }
  if (!seen || row === null) return { outcome: "not_served" };

  let answer;
  try {
    answer = await view.readInObject(path, { start: plain ? false : start });
  } catch {
    return { outcome: "unavailable" };
  }
  return objectReadOutcome({ answer, privacy, path, plain });
}

/**
 * What one answer from the object (`readInObject`, or one path of `readManyInObject`) means for the reader, who has
 * already been judged: `read`, `not_served` or `unavailable`, as `readOneInObject` answers.
 */
export function objectReadOutcome({ answer, privacy, path, plain = false }) {
  const { rules, overrides } = privacy;
  // Not this object's to answer (a Tex note, a row that moved on the way): `storedNoteRead.js` answers it.
  // A row gone since the lookup above is `{miss: true}` (`store/workspaceRouting.js`), with no Markdown to read.
  if (answer === null || answer === undefined || answer.miss === true) return { outcome: "not_served" };
  // The engine could not give the history's text just now (a save still waiting on an earlier one, say). Not a
  // refusal: the reader may read this note, and the app keeps what it shows and asks again. A plain read never
  // needed the history, so it is answered from the Markdown the answer carries.
  if (answer.error && !(plain && answer.markdown)) return { outcome: "unavailable" };

  const markdown = answer.markdown;
  const collaboration = plain ? null : (answer.collaboration ?? null);
  const encrypted = isEncryptedNote(markdown.text);
  const visibility = effectiveVisibility(path, rules, overrides);
  const inherited = visibilityOf(path, rules);
  return {
    outcome: "read",
    markdownText: markdown.text,
    note: {
      kind: "file",
      path,
      text: collaboration?.text ?? markdown.text,
      ...(typeof answer.noteId === "string" ? { noteId: answer.noteId } : {}),
      etag: collaboration?.etag ?? markdown.etag,
      ...(collaboration ? { rawEtag: markdown.etag, documentId: collaboration.documentId } : {}),
      visibility,
      inherited,
      exception: visibility !== inherited,
      readOnly: encrypted,
      encrypted,
    },
  };
}

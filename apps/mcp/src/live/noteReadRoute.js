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
 * The answer is the shape `files.readNote` answers (`OpenNote` in the app). What this route does not serve answers
 * 409 `not_object`, and the app asks the control plane as before: a workspace whose notes are not in its object yet,
 * a file that is not a Markdown note (a sheet is served to a peek alone), a Tex note (in Tex's store), and a name with no note this reader may open.
 * That last one is the same answer whether the note is missing or held back, and the control plane then judges it
 * as it always has, following a renamed note's old address to where it went.
 *
 * Who may read is judged here by the session's own scope and names, as `/collaboration` judges them, and the object is
 * asked only once the reader has passed: a private note's words never leave the object for somebody who may not read
 * them. A password-encrypted note is answered as its ciphertext, read-only, as the control plane answers it.
 */

import { canSee, effectiveVisibility, isPlumbing, PRIVACY_KEY, visibilityOf } from "../privacy/engine.js";
import { isEncryptedNote } from "../encryption/format.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { countPersonOpen } from "../search/opens.js";
import { countPersonMailRead } from "../mail/reads.js";
import { personalNameFor } from "../context/identity.js";
import { isSheetPath } from "../../../../packages/shared/src/fileKinds.cjs";

export const NOTE_READ_PATH = "/files/read";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;

const notServed = () => json({ error: "not_object" }, 409);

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
export async function handleNoteRead(request, store, session) {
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
  // Pictures, PDFs and the rest, and the old access file, stay with the control plane's read. A sheet (`.csv`) is
  // served only to a peek, its text as stored: what a Projects panel reads its pull requests from
  // (`data/github/pull-requests.csv`, SUPA-182 part 4). Opening a sheet to edit it still goes to the control plane.
  const sheetPeek = peek && isSheetPath(path);
  if ((!path.endsWith(".md") && !sheetPeek) || path.toLowerCase() === PRIVACY_KEY) return notServed();

  const view = objectReadView(store);
  if (view === null) return notServed();

  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const read = await readOneInObject({ view, session, privacy, path, start: !peek, plain: sheetPeek });
  if (read.outcome === "not_served") return notServed();
  if (read.outcome === "unavailable") return json({ error: "unavailable" }, 503);
  // One open by this person, for search to rank by (`search/opens.js`).
  if (opened) countPersonOpen(store, path);
  // And, for a note with mail, this person's read receipt (`mail/reads.js`).
  if (opened) countPersonMailRead(store, path, { userId: session.actorUserId, name: personalNameFor(session), text: read.markdownText });
  return json(read.note);
}

/**
 * The view a read inside the workspace's object goes through (the id layer's `oneRead`, which looks a name up once),
 * or `null` where this request's store cannot answer one: not object home, behind, or no such view. A `null` is the
 * control plane's to read.
 */
export function objectReadView(store) {
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object" || reading.behind === true) return null;
  const view = typeof store.oneRead === "function" ? store.oneRead(store) : store;
  return typeof view.readInObject === "function" && typeof view.noteAt === "function" ? view : null;
}

/**
 * One note read for `session` inside the object, judged here first: `canSee` over the held rules, then the row looked
 * up for every reader so a held-back note costs what a missing one costs, and only then the object asked for its
 * words. `{outcome: "read", note, markdownText}`, `{outcome: "not_served"}` (the control plane reads it, as for a
 * note this reader may not open, a Tex note, or a row gone on the way), or `{outcome: "unavailable"}` (the engine
 * could not give the history's text just now). Shared by `/files/read` and `/files/read-many`.
 *
 * `plain` answers the Markdown as stored, with no editing history read into it: what a folder List and the offline
 * copy's retry read (`files.readNotes` with `plain`).
 */
export async function readOneInObject({ view, session, privacy, path, start = false, plain = false }) {
  const { rules, overrides } = privacy;
  const seen = canSee(path, session.scope, rules, overrides, session.grantedGroups);
  const row = await view.noteAt(path).catch(() => null);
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
  // Not this object's to answer (a Tex note, a row that moved on the way): the control plane reads it, as before.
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

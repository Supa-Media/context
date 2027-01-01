/**
 * What the app's save (`POST /files/write`, `noteWriteRoute.js`) does with a file nobody edits live, and the words of
 * each refusal. The control plane made these saves until 2027-01-01 (`files.writeNote`, SUPA-93); its rules are kept:
 *
 *  - a passphrase-locked note is sealed on the person's device, so what arrives is ciphertext. Over a locked note it
 *    lands only as another envelope for the same recipients (`encryption/replace.js`); plaintext lands only with
 *    `unlock`, which the app sends from "Remove encryption" and nothing else;
 *  - locking an ordinary note seals its editing history with it, so no readable copy is left there;
 *  - any other text file, a note past the live editor's limit and a file with no history are never merged: the save lands over
 *    the exact version it was typed against, or is a conflict.
 */

import { eligible, readDocument, sealDocument, supported } from "@context/collaboration";
import { isEncryptedNote } from "../encryption/format.js";
import { mayReplaceEncrypted } from "../encryption/replace.js";
import { json } from "../http/responses.js";
import { byteSize } from "../notes/format.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { NOTE_CAP_REACHED } from "../store/noteCap.js";

/** One refusal as the app reads it: `error` for a build that knows no code, and a code and words the person is shown. */
export const refused = (status, error, code, message, currentEtag) =>
  json({ error, code, message, ...(typeof currentEtag === "string" ? { currentEtag } : {}) }, status);

/** Held back and never there answer alike. */
export const missing = () => refused(404, "not_found", "FILE_NOT_FOUND", "That file does not exist.");
export const tooLarge = (bytes) => refused(413, "too_large", "CONTENT_TOO_LARGE", `A note must be at most ${bytes} bytes.`);
export const twinned = (message) => refused(409, "destination_exists", "DESTINATION_EXISTS", message);
export const full = (error) => refused(403, "note_cap_reached", NOTE_CAP_REACHED, String(error.message));
/** A link's new note that could not be settled now. The device keeps it and sends it again. A 409, which an app build from before
 * this answer asks the control plane about; a 503 would count against the note there. */
export const later = () => refused(409, "unavailable", "LINKED_RETRY", "That note is not saved yet. It will be sent again.");
const unsafe = () => refused(503, "unsafe", "STORAGE_UNSAFE", "This note cannot be saved safely for collaborative editing.");

/** Whether the editing history holds this note, so a save is merged into it. */
export const editedLive = (store, path, storedText, limit) =>
  !isEncryptedNote(storedText) && supported(store) && eligible(path, storedText) && byteSize(storedText) <= limit;

/** What a locked note refuses, asked before its version: no newer version would make the save allowed. Else null. */
export function lockRefusal({ text, unlock }, storedText, etag) {
  const sealed = isEncryptedNote(text);
  if (unlock) {
    if (sealed) return refused(409, "encrypted", "NOTE_ENCRYPTED", "That replacement is itself an encrypted note, so it does not take the lock off.");
    return isEncryptedNote(storedText) ? null : refused(409, "not_encrypted", "NOTE_NOT_ENCRYPTED", "That note is not encrypted; save it the ordinary way.", etag);
  }
  if (!isEncryptedNote(storedText) || mayReplaceEncrypted(storedText, text)) return null;
  return refused(409, "encrypted", "NOTE_ENCRYPTED", "That note is encrypted. Its content is stored as ciphertext and can only be edited through a client that can decrypt it.", etag);
}

const MOVED_ON = new Set(["BASE_MISSING", "CONFLICT", "GENERATION_MISMATCH", "SEAL_CONFLICT", "CONCURRENT_WRITE"]);

/** An ordinary note locked: its history is sealed with it. `{etag}`, or `{refusal}`. */
async function seal(store, { path, text, expectedEtag }, stored, conflict) {
  try {
    const base = await readDocument(store, path);
    const sealed = await sealDocument(store, path, { documentId: base.documentId, expectedEtag, text });
    return { etag: sealed.etag };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (MOVED_ON.has(code)) return { refusal: conflict("changed", stored.etag) };
    if (code !== "") return { refusal: unsafe() };
    throw error;
  }
}

/** The save over `stored`, unmerged: `{etag, conflictCheck}`, or `{refusal}`. `live` is `editedLive`'s answer. */
export async function writeOver(store, asked, stored, { live, conflict }) {
  if (live) {
    const sealed = await seal(store, asked, stored, conflict);
    return sealed.refusal ? sealed : { ...sealed, conflictCheck: "conditional" };
  }
  if (stored.etag !== asked.expectedEtag) return { refusal: conflict("changed", stored.etag) };
  // Storage that can't hold a write to a version was just compared with what the app read, and the app says so.
  const held = store.capabilities?.conditionalWrite === true;
  const put = await store.put(asked.path, asked.text, held ? { onlyIf: { etagMatches: stored.etag } } : undefined);
  if (put) return { etag: put.etag, conflictCheck: held ? "conditional" : "read-compare" };
  const now = await getWithLegacyFallback(store, asked.path).catch(() => null);
  return { refusal: conflict("changed", now?.etag) };
}

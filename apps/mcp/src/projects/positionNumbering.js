/**
 * Automatic permanent position numbers (SUPA-281). A position's note, `organization/positions/<slug>/about.md`, saved
 * with no valid `pos:` line is given the next free `pos-N` in the same save (agent writes, `write_note`) or as a merge
 * just behind it (app saves). The counter lives in the workspace object (`positionNext`, `workspaceStore/projectIdFacts.js`),
 * above every number any position note, live or archived, holds, so a number is never handed out twice or reused. A
 * rewrite that drops or changes the number of a note that had one gets the stored number back: the number is the
 * position's identity. Same shape as `projectIds.js`; an id is never worth a failed save.
 */
import { readDocument as readCollaborationDocument, eligible as collaborationEligible } from "@context/collaboration";
import { setNoteProperty } from "../lists.js";
import { noteProperties } from "../lists/properties.js";
import { isEncryptedNote } from "../encryption.js";
import { replaceNoteText } from "../tools/notes/replaceInObject.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { positionNumber } from "./positionIds.js";
import { positionSlugOf } from "./positionPaths.js";

const KEY = "pos";

/** Whether `path` is a position's folder note, the one that carries `pos:`. */
export const isPositionAbout = (path) => typeof path === "string" && path.endsWith("/about.md") && positionSlugOf(path) !== null;

const numberIn = (text) => positionNumber(noteProperties(text)?.[KEY]);

function withNumber(text, id) {
  const set = setNoteProperty(text, KEY, id);
  return "error" in set ? null : set.text;
}

async function nextPositionId(store) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "positionNext" }).catch(() => null);
  return Number.isSafeInteger(answer?.n) && answer.n > 0 ? `pos-${answer.n}` : null;
}

/** `write_note`'s text with the position's number kept or given. Unchanged for any other note, a sealed one, or no answer. */
export async function positionNumberForWrite(store, path, content, storedBody) {
  if (!isPositionAbout(path) || typeof content !== "string" || isEncryptedNote(content) || (typeof storedBody === "string" && isEncryptedNote(storedBody))) return content;
  try {
    if (numberIn(content) !== null) return content;
    const kept = typeof storedBody === "string" ? numberIn(storedBody) : null;
    const id = kept ?? (await nextPositionId(store));
    if (id === null) return content;
    return withNumber(content, id) ?? content;
  } catch {
    return content;
  }
}

/** After an app save: the same, as a merge on the saved version. Returns the work's promise (also handed to `store.defer`). */
export function stampPositionNumberAfterSave(store, path, committed, before) {
  if (!isPositionAbout(path) || typeof committed?.text !== "string" || typeof committed.etag !== "string" || isEncryptedNote(committed.text)) return null;
  if (numberIn(committed.text) !== null) return null;
  const work = (async () => {
    try {
      const current = await readCollaborationDocument(store, path);
      if (typeof current?.text !== "string" || current.text !== committed.text || !collaborationEligible(path, current.text)) return "superseded";
      const id = (typeof before === "string" && !isEncryptedNote(before) ? numberIn(before) : null) ?? (await nextPositionId(store));
      if (id === null) return "no_number";
      const text = withNumber(current.text, id);
      if (text === null) return "skipped";
      const result = await replaceNoteText(store, path, { expectedEtag: current.etag, onlyCurrent: true, text });
      await announceCommittedToPresence(store, path, result);
      return "stamped";
    } catch {
      return "skipped";
    }
  })();
  if (typeof store?.defer === "function") {
    try {
      store.defer(work);
    } catch {
      // A host that refuses waitUntil still runs the work, unawaited.
    }
  }
  return work;
}

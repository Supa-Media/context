/**
 * Automatic permanent position numbers (SUPA-281). A position's note, `organization/positions/<slug>/about.md`, saved
 * with no valid `pos:` line is given the next free `pos-N` in the same save (agent writes, `write_note`) or as a merge
 * just behind it (app saves). The counter lives in the workspace object (`positionNext`, `workspaceStore/positionNumbers.js`),
 * above every number any position note, live or archived, holds, so a number is never handed out twice or reused. A
 * rewrite that drops or changes the number of a note that had one gets the stored number back: the number is the
 * position's identity. A note that had no number and brings one another position already holds (a copied seat note)
 * gets the next one instead. Same shape as `projectIds.js`; an id is never worth a failed save.
 *
 * Runs only where `CONTEXT_ORG_CORE` covers the workspace (that is where `pos:` is the permanent id) and
 * `CONTEXT_POSITION_NUMBERS` is on: "on" for every workspace, or a list of workspace names. Anything else, unset
 * included, is off: the rollback switch. Seats already numbered keep their numbers.
 */
import { readDocument as readCollaborationDocument, eligible as collaborationEligible } from "@context/collaboration";
import { setNoteProperty } from "../lists.js";
import { noteProperties } from "../lists/properties.js";
import { isEncryptedNote } from "../encryption.js";
import { replaceNoteText } from "../tools/notes/replaceInObject.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { positionNumber } from "../seats/positionIds.js";
import { positionSlugOf } from "../seats/positionPaths.js";
import { orgCoreOn } from "../seats/orgCore.js";

const KEY = "pos";

/** Whether `path` is a position's folder note, the one that carries `pos:`. */
export const isPositionAbout = (path) => typeof path === "string" && path.endsWith("/about.md") && positionSlugOf(path) !== null;

/** Whether numbering runs for the workspace named `workspaceSlug`: `CONTEXT_POSITION_NUMBERS` on, under `CONTEXT_ORG_CORE`. */
export function positionNumbersOn(env, workspaceSlug) {
  return orgCoreOn(env, workspaceSlug) && orgCoreOn({ CONTEXT_ORG_CORE: env?.CONTEXT_POSITION_NUMBERS }, workspaceSlug);
}

const on = (store, workspaceSlug) => positionNumbersOn(store?.env, workspaceSlug ?? store?.actor?.workspaceSlug);

const numberIn = (text) => positionNumber(noteProperties(text)?.[KEY]);

const storedNumber = (text) => (typeof text === "string" && !isEncryptedNote(text) ? numberIn(text) : null);

function withNumber(text, id) {
  const set = setNoteProperty(text, KEY, id);
  return "error" in set ? null : set.text;
}

async function nextPositionId(store) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "positionNext" }).catch(() => null);
  return Number.isSafeInteger(answer?.n) && answer.n > 0 ? `pos-${answer.n}` : null;
}

/** Whether another position note, live or archived, holds `id`; null when the object cannot say. */
async function heldElsewhere(store, id, path) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "positionHeld", id, path }).catch(() => null);
  return typeof answer?.held === "boolean" ? answer.held : null;
}

/**
 * The number `text` should carry, or null to leave it as written: the stored number when the note had one, the typed
 * one when no other position holds it (or the object cannot say), else the next free one.
 */
async function numberFor(store, path, text, stored) {
  const given = numberIn(text);
  const kept = storedNumber(stored);
  if (kept !== null) return given === kept ? null : kept;
  if (given !== null && (await heldElsewhere(store, given, path)) !== true) return null;
  return await nextPositionId(store);
}

/** `write_note`'s text with the position's number kept or given. Unchanged for any other note, a sealed one, or no answer. */
export async function positionNumberForWrite(store, path, content, storedBody) {
  if (!isPositionAbout(path) || typeof content !== "string" || isEncryptedNote(content) || (typeof storedBody === "string" && isEncryptedNote(storedBody))) return content;
  if (!on(store)) return content;
  try {
    const id = await numberFor(store, path, content, storedBody);
    if (id === null) return content;
    return withNumber(content, id) ?? content;
  } catch {
    return content;
  }
}

/**
 * After an app save: the same, as a merge on the saved version. Returns the work's promise (also handed to
 * `store.defer`), or null when there is nothing to do.
 */
export function stampPositionNumberAfterSave(store, path, committed, before, { workspaceSlug } = {}) {
  if (!isPositionAbout(path) || typeof committed?.text !== "string" || typeof committed.etag !== "string" || isEncryptedNote(committed.text)) return null;
  if (!on(store, workspaceSlug)) return null;
  const given = numberIn(committed.text);
  const kept = storedNumber(before);
  // The note keeps the number it had: nothing to ask.
  if (given !== null && given === kept) return null;
  const work = (async () => {
    try {
      const id = await numberFor(store, path, committed.text, before);
      if (id === null) return "kept";
      const current = await readCollaborationDocument(store, path);
      if (typeof current?.text !== "string" || current.text !== committed.text || !collaborationEligible(path, current.text)) return "superseded";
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

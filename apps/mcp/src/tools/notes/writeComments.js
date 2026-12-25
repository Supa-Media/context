/**
 * A note's comments in a whole-note save (`write.js`), its own step beside the mail's (`writeMail.js`): an app that
 * replaces a note's text and leaves its comments out keeps them, and is told so (SUPA-420, `docs/decisions/comments.md`).
 * What is kept, and where a thread goes back, is `notes/keepComments.js`.
 *
 * `commentsOwn` is the way through for the two saves that mean to take a comment's words out: `comment.js` deleting one,
 * and an owner's `redact.js`. It is an option of `toolWriteNote`, never an argument, so no tool call can pass it, and it
 * is not `mailOwn`, which every mail send sets.
 */

import { isDrawingPath } from "../../../../../packages/drawings/src/excalidraw.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../../encryption.js";
import { keepComments } from "../../notes/keepComments.js";
import { openStoredNote } from "../../notes/sealing.js";

/** `CONTEXT_KEEP_COMMENTS`: on unless the deployment says "off", the rollback switch. */
export function keepsComments(env) {
  return String(env?.CONTEXT_KEEP_COMMENTS ?? "on").trim().toLowerCase() !== "off";
}

/**
 * `{ content, kept }` to save. `storedBody` is the version the save is checked against: the save is refused as a
 * conflict where the note has moved on from it, so a comment deleted or redacted since is never brought back.
 */
export async function commentsInSave(store, path, storedBody, content, options) {
  const alone = { content, kept: null };
  if (storedBody === null || options.commentsOwn === true || !isNotePath(path) || isDrawingPath(path) || !keepsComments(store.env)) return alone;
  let stored = storedBody;
  if (isEncryptedNote(storedBody)) {
    const opened = await openStoredNote(store, storedBody);
    // No key: `write.js` refuses the whole save before anything is stored.
    if (!opened.ok) return alone;
    stored = opened.text;
  }
  const kept = keepComments(stored, content);
  return kept === null ? alone : { content: kept.text, kept };
}

/**
 * What a save says when it left comments out, or changed them. Counts only, never a comment's words. `deletedWith` is
 * how this client deletes one, where that is not the six tools' `write`: ChatGPT has `delete_comment`.
 */
export function savedCommentLines(kept, deletedWith) {
  if (kept === null) return "";
  const { threads, unplaced } = kept;
  const one = threads === 1;
  return (
    `\ncomments: this save left out or changed ${threads} comment thread${one ? "" : "s"}, so ${one ? "it was" : "they were"} kept` +
    (unplaced === 0 ? "" : `; ${unplaced} no longer ${unplaced === 1 ? "has its" : "have their"} words in the text (gone, or there more than once), so ${unplaced === 1 ? "it stays" : "they stay"} without a place`) +
    `. To delete a comment, use ${deletedWith ?? "write action comment with action delete"}`
  );
}

/**
 * A note's mail in a whole-note save (`write.js`), its own step: agents share that record, so a save never loses it,
 * never writes it, and never posts in a memo it may not (`docs/decisions/note-mail.md`).
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { isEncryptedNote } from "../../encryption.js";
import { memoWriteRefusal } from "../../mail/memo.js";

/** `{content, keptMail, mailPutBack}` to save, or `{refusal}`. Not for a sheet. */
export async function mailInSave(store, path, storedBody, next, options) {
  const sealed = storedBody !== null && isEncryptedNote(storedBody);
  let content = next;
  // A rewrite that left out the note's mail is given it back: agents share that record (`mail.cjs` `keepMailBlock`).
  let keptMail = false;
  if (storedBody !== null && !sealed) {
    const kept = mail.keepMailBlock(storedBody, content);
    if (kept !== null) {
      content = kept;
      keptMail = true;
    }
  }
  // And a save never writes the mail itself: the name on a line is the sender's, checked where a line is sent, and the
  // workspace hands it to a bot whose folder the note sits in (`mail.cjs` `mailBlockWritten`,
  // `workspaceStore/botMail.js`). A block that came back changed is put back as the note holds it, so a save is never
  // refused over it and a retyped block cannot lose a line either. `write action mail` passes `mailOwn`, and an owner's
  // redact (`redact.js`), which changes only its phrase in them.
  let mailPutBack = false;
  if (options.mailOwn !== true && !sealed && mail.mailBlockWritten(storedBody, content)) {
    const bare = mail.stripMail(content);
    content = (storedBody === null ? null : mail.keepMailBlock(storedBody, bare)) ?? bare;
    mailPutBack = true;
  }
  // A memo's mail is posted only by its area's owner or delegate, and only they turn it on or off (`mail/memo.js`).
  // TODO(memo): the object checks this too (`workspaceStore/memoCheck.js`); goes with the `served: false` fallback.
  const refusal = sealed ? null : await memoWriteRefusal(store, path, storedBody, content, options.memoWho);
  return refusal ? { refusal } : { content, keptMail, mailPutBack };
}

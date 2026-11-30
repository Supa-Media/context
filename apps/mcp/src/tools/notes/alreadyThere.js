/**
 * A whole-note write with no `expected_etag` over a collaboratively edited note that is already there: refused, with
 * what is there and its version, as a changed-since-read conflict answers (`write.js`). A create that meant to edit
 * merges into this and writes again with the etag, with no read in between (2026-11-29 audit: Tex re-read to learn it).
 *
 * Like a read, it starts no document: a note nothing has edited together answers with its Markdown and the Markdown's
 * etag, which every write accepts until the note changes (`read.js`, `notes/version.js`). A refusal never writes.
 */

import { readDocumentIfStarted } from "@context/collaboration";

export async function alreadyThereRefusal(store, path, existing, storedBody, started = readDocumentIfStarted) {
  const document = await started(store, path).catch(() => undefined);
  const current = document === undefined ? null : document ?? { etag: existing?.etag, text: storedBody };
  if (current === null || typeof current.etag !== "string" || typeof current.text !== "string") {
    return `conflict: a collaboratively edited note already exists at ${path}; re-read it and include expected_etag to update it`;
  }
  return (
    `conflict: a collaboratively edited note already exists at ${path} (current etag ${current.etag}). ` +
    `Merge your change into the current content below, and write again with expected_etag.\n\n${current.text}`
  );
}

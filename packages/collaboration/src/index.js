/*
 * The package's public surface, and nothing else. The engine is split by
 * responsibility into the modules beside this file — storage layout, Yjs
 * documents, durable records, structural recovery, loading, commits and
 * lifecycle transitions — and this file re-exports exactly the names
 * `index.d.ts` declares.
 *
 * Every entry that takes a store runs on its own operation scope (`scoped`,
 * `address.js`), so the note ids the engine looks up are asked once per
 * operation and never kept past it.
 */

import { readDocument as read, readDocumentIfStarted as readIfStarted, documentStarted as started, commitUpdate as commit } from "./commit.js";
import { replaceText as replace } from "./replace.js";
import { sealDocument as seal, moveDocument as move, tombstoneDocument as tombstone, restoreDocument as restore } from "./lifecycle.js";
import { renameDocument as rename } from "./rename.js";
import { eraseDocument as erase } from "./erase.js";
import { purgeHistory as purge } from "./purgeHistory.js";
import { firstSavedAt, noteVersions as versions } from "./history.js";
import { noteOfDocument as documentNote, pathHeadLive, scoped } from "./address.js";
import { CollaborationError, fail, supported } from "./storage.js";
import { fileHeadsByNote as fileHeads } from "./backfill.js";

/** `entry` with its store argument scoped to one operation. */
const scopedEntry = (entry) => (store, ...rest) => entry(scoped(store), ...rest);

/**
 * An entry that changes a note's document or its history, refused before anything is written where the store says its
 * caller only reads the note (`readOnlyAt`): the engine's records sit under their own keys, which no path rule covers.
 * An entry that removes a note or any of its history is refused, too, where the caller may only save it (`keptAt`).
 */
const refusing = (words, ...marks) => (entry) => (store, path, ...rest) => {
  const refused = (at) => typeof at === "string" && marks.some((mark) => typeof store?.[mark] === "function" && store[mark](at));
  if (refused(path) || refused(rest[0])) return Promise.reject(fail("READ_ONLY_ROW", words));
  return entry(scoped(store), path, ...rest);
};
const writingEntry = refusing("this note can only be read by this connection, so it can't be changed from here", "readOnlyAt");
const removingEntry = refusing("this connection can't remove this note or its history", "readOnlyAt", "keptAt");

export { eligible } from "./eligibility.js";
export { CollaborationError, supported };
export const readDocument = scopedEntry(read);
export const readDocumentIfStarted = scopedEntry(readIfStarted);
export const documentStarted = scopedEntry(started);
export const commitUpdate = writingEntry(commit);
export const replaceText = writingEntry(replace);
export const sealDocument = removingEntry(seal);
export const moveDocument = removingEntry(move);
export const tombstoneDocument = removingEntry(tombstone);
export const restoreDocument = removingEntry(restore);
export const renameDocument = removingEntry(rename);
export const eraseDocument = removingEntry(erase);
export const purgeHistory = removingEntry(purge);
/** A note's recent versions as text, newest first, or `null` when it has no document yet (`history.js`). */
export const noteVersions = scopedEntry(versions);
/** The earliest save time a note's history keeps, without rebuilding versions (`history.js`). */
export const noteFirstSavedAt = scopedEntry(firstSavedAt);
/** The note id a document was made for, or `null`. */
export const noteOfDocument = scopedEntry(documentNote);
export const fileHeadsByNote = scopedEntry(fileHeads);
export { pathHeadLive };
export { isCurrentEtag } from "./records.js";
export { answerOneNote, commitOneNote, readOneNote, replaceOneNote } from "./oneNote.js";

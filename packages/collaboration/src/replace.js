/** Replacing text against an exact retained base, preserving unseen Yjs items. */

import * as Y from "yjs";
import { diffTextDetail, rememberedDiffs } from "./textDiff.js";
import { eligible } from "./eligibility.js";
import {
  MAX_RETRIES,
  SCHEMA_VERSION,
  base64ToBytes,
  bytesToBase64,
  fail,
  isObject,
  operationKey,
  parseJson,
  put,
  readObject,
  requireSupported,
} from "./storage.js";
import { applyUpdateTo, assertTextSize, docFromSnapshot } from "./ydoc.js";
import { assertExpectedRevision, makeResult, readRevision } from "./records.js";
import { ready } from "./load.js";
import { markedRevision } from "./versions.js";
import { commitSnapshot } from "./commit.js";
import { replayResolution } from "./replay.js";

function editOperations(before, after, diff) {
  const operations = [];
  let baseIndex = 0;
  for (const part of diff(before, after).parts) {
    if (part.added) {
      const previous = operations.at(-1);
      if (previous && previous.index + previous.deleteCount === baseIndex && previous.deleteCount > 0) previous.insert += part.value;
      else operations.push({ index: baseIndex, deleteCount: 0, insert: part.value });
    } else if (part.removed) {
      operations.push({ index: baseIndex, deleteCount: part.value.length, insert: "" });
      baseIndex += part.value.length;
    } else baseIndex += part.value.length;
  }
  return operations;
}

/** Edit `doc`'s text into `targetText`, in place. `diff` is the replacement's own (`rememberedDiffs`). */
function applyTextDiff(doc, targetText, diff = diffTextDetail) {
  const text = doc.getText("note");
  const operations = editOperations(text.toString(), targetText, diff);
  for (let index = operations.length - 1; index >= 0; index -= 1) {
    const operation = operations[index];
    if (operation.deleteCount) text.delete(operation.index, operation.deleteCount);
    if (operation.insert) text.insert(operation.index, operation.insert);
  }
}

function replacementUpdate(baseSnapshot, targetText, diff) {
  const base = docFromSnapshot(baseSnapshot);
  const beforeVector = Y.encodeStateVector(base);
  applyTextDiff(base, targetText, diff);
  return { base, update: Y.encodeStateAsUpdate(base, beforeVector) };
}

/** How many applied replacements a document remembers, so a resend can be recognised. */
const REMEMBERED_SENDS = 64;

function withSend(state, send) {
  const sends = Array.isArray(state.sends) ? state.sends : [];
  return [...sends, send].slice(-REMEMBERED_SENDS);
}

/** Remember a send that changed nothing, so a resend of it changes nothing either. */
async function rememberSend(store, loaded, send) {
  const next = { ...loaded.state, sends: withSend(loaded.state, send) };
  const written = await put(store, loaded.head.stateKey, JSON.stringify(next), { etagMatches: loaded.stateEtag });
  return written ? makeResult(next, loaded.revision) : null;
}

async function cachedReplacementUpdate(store, key, documentId, generation, expectedEtag, text, baseSnapshot, diff) {
  const existing = await readObject(store, key);
  if (existing) {
    const value = parseJson(existing.text, "replacement operation");
    if (
      value.schemaVersion !== SCHEMA_VERSION ||
      value.kind !== "replacement" ||
      value.documentId !== documentId ||
      value.generation !== generation ||
      value.expectedEtag !== expectedEtag ||
      value.text !== text ||
      typeof value.update !== "string"
    ) throw fail("CORRUPT_STATE", "replacement operation identity was reused");
    return base64ToBytes(value.update);
  }
  const generated = replacementUpdate(baseSnapshot, text, diff).update;
  const value = {
    schemaVersion: SCHEMA_VERSION,
    kind: "replacement",
    documentId,
    generation,
    expectedEtag,
    text,
    update: bytesToBase64(generated),
  };
  const written = await put(store, key, JSON.stringify(value), { absent: true });
  if (written) return generated;
  const raced = await readObject(store, key);
  if (!raced) throw fail("STORAGE_WRITE_FAILED", "replacement operation could not be retained");
  const racedValue = parseJson(raced.text, "replacement operation");
  if (
    racedValue.schemaVersion !== SCHEMA_VERSION ||
    racedValue.kind !== "replacement" ||
    racedValue.documentId !== documentId ||
    racedValue.generation !== generation ||
    racedValue.expectedEtag !== expectedEtag ||
    racedValue.text !== text ||
    typeof racedValue.update !== "string"
  ) throw fail("CORRUPT_STATE", "replacement operation identity was reused");
  return base64ToBytes(racedValue.update);
}

/**
 * Replace an agent's exact retained base while preserving unseen Yjs items.
 *
 * With `onlyCurrent`, the base must be the document's current version (or
 * the Markdown etag of a document nothing has changed since it started), and
 * any other base is a `CONFLICT`: a whole-note write from an agent is refused,
 * not merged, once the note has moved past what it read.
 *
 * With `unseen`, the sender states that none of what the document gained since
 * the base is its own, other than earlier sends of this exact base and text.
 * A sender that cannot promise that must leave it off, or its own words are
 * inserted twice.
 */
export async function replaceText(store, path, input) {
  requireSupported(store);
  if (!eligible(path, "")) throw fail("INELIGIBLE_DOCUMENT", "document is not eligible for collaboration");
  if (!isObject(input) || typeof input.expectedEtag !== "string" || typeof input.text !== "string" || (input.documentId !== undefined && typeof input.documentId !== "string")) {
    throw fail("INVALID_ARGUMENT", "expectedEtag and text are required");
  }
  let loaded = await ready(store, path);
  // Deciding how to apply the text and then applying it ask for the same diff: computed once for this replacement.
  const diff = rememberedDiffs();
  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    if (input.documentId !== undefined && loaded.state.documentId !== input.documentId) throw fail("GENERATION_MISMATCH", "document generation does not match");
    if (loaded.state.deferredUpdates.length > 0) throw fail("DEPENDENCY_PENDING", "replacement waits for missing Yjs dependencies");
    // A writer that names the version it read, and means it: anything since
    // is somebody else's edit, so the write is a conflict rather than a merge.
    // Checked on every attempt, so a commit lost to a race is refused too.
    if (input.onlyCurrent === true) assertExpectedRevision(loaded.state, input.expectedEtag);
    // The same base and text again is a resend whose first answer was lost. It
    // already had its effect; merging it into whatever was edited since would
    // add its words a second time. Remembered in the same write that applies it.
    const key = await operationKey(loaded.state.documentId, input.expectedEtag, input.text);
    // Only the hash is kept: the state is rewritten on every save.
    const send = key.slice(key.lastIndexOf("/") + 1, -".json".length);
    if (Array.isArray(loaded.state.sends) && loaded.state.sends.includes(send)) return makeResult(loaded.state, loaded.revision);
    let baseRevision;
    const tokenMatch = /^c2\.([A-Za-z0-9-]+)\.([A-Za-z0-9-]+)$/.exec(input.expectedEtag);
    if (tokenMatch) {
      if (tokenMatch[1] !== loaded.state.documentId) throw fail("GENERATION_MISMATCH", "the requested base belongs to another generation");
      const suffix = tokenMatch[2];
      if (!/^[A-Za-z0-9-]+$/.test(suffix)) throw fail("BASE_MISSING", "the requested Markdown base is invalid");
      // The base is usually the revision just loaded (nobody wrote since the caller read): no second read.
      // A recent revision is rebuilt from the marker its state keeps; an older one is a kept version's file.
      baseRevision = suffix === loaded.state.revision ? loaded.revision : (markedRevision(loaded.state, loaded.revision, suffix) ?? (await readRevision(store, loaded.state.documentId, suffix)));
    } else if (input.expectedEtag === loaded.state.legacyRawEtag) {
      baseRevision = loaded.state.legacyRevision === loaded.state.revision ? loaded.revision : await readRevision(store, loaded.state.documentId, loaded.state.legacyRevision);
    } else {
      throw fail("BASE_MISSING", "the requested Markdown base is no longer retained");
    }
    if (baseRevision.value.generation !== loaded.state.generation) throw fail("GENERATION_MISMATCH", "the requested base belongs to another generation");
    assertTextSize(input.text);
    const current = docFromSnapshot(loaded.revision.value.snapshot);
    // The writer's own typing, replayed against a base from before it landed,
    // must not be inserted a second time. See `replay.js`.
    const base = docFromSnapshot(baseRevision.value.snapshot);
    // A sender that has seen nothing since the base says so (`unseen`): then
    // what reads like its own late typing is a peer's, and both are kept. Its
    // own resends are recognised above.
    const replay = input.unseen === true ? null : replayResolution(base, current, input.text, diff);
    if (replay === "unchanged") {
      // Text equal to its own base asks for nothing, then or later.
      if (base.getText("note").toString() === input.text) return makeResult(loaded.state, loaded.revision);
      const result = await rememberSend(store, loaded, send);
      if (result) return result;
      loaded = await ready(store, path);
      continue;
    }
    if (replay === "rebase") {
      applyTextDiff(current, input.text, diff);
      const result = await commitSnapshot(store, path, loaded, loaded.state.documentId, current, withSend(loaded.state, send));
      if (result) return result;
      loaded = await ready(store, path);
      continue;
    }
    const update = await cachedReplacementUpdate(
      store,
      key,
      loaded.state.documentId,
      loaded.state.generation,
      input.expectedEtag,
      input.text,
      baseRevision.value.snapshot,
      diff,
    );
    applyUpdateTo(current, update);
    const result = await commitSnapshot(store, path, loaded, loaded.state.documentId, current, withSend(loaded.state, send));
    if (result) return result;
    loaded = await ready(store, path);
  }
  throw fail("CONCURRENT_WRITE", "collaboration state kept changing during replacement");
}

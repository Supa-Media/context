/**
 * `move_note`, `move_notes` and `move_folder` in a workspace whose notes are kept by id: each is made in the
 * workspace's object (`objectMove.js`), which decides it and moves the rows; nothing is copied. A workspace whose
 * object cannot be asked just now answers that and moves nothing: the old way would move the frozen copies.
 */

import { versionMatches } from "../../notes/version.js";
import { withActivityHint } from "../../live/activityHint.js";
import { canSee, effectiveVisibility, hasOverride, narrowerVisibility, visibilityOf } from "../../privacy/engine.js";
import { probeWithLegacyFallback } from "../../notes/storage.js";
import { toolError, toolText, writePermissionError } from "../results.js";
import { readDocument as readCollaborationDocument } from "@context/collaboration";
import { FOLLOWING_LINE, NOT_NOW, startObjectMove, startObjectMoveBatch } from "./objectMove.js";

/** The etag `read_note` answers for a note with editing history: its collaboration revision, not a storage version. */
const COLLABORATION_ETAG = "c2.";

/**
 * The version the control plane compares a row move against. `read_note`
 * hands out a note's collaboration etag (`c2.…`) where it has editing history,
 * and the row holds the stored object's etag, so the two never matched and
 * every move or archive of such a note was refused as changed. A collaboration
 * etag is checked here against the document, then exchanged for the stored
 * version; any other etag passes as it is.
 *
 * @returns {Promise<{etag?: string, conflict?: true}>}
 */
export async function rowVersionOf(store, path, expected) {
  if (typeof expected !== "string" || !expected.startsWith(COLLABORATION_ETAG)) return { etag: expected };
  let current;
  try {
    current = await readCollaborationDocument(store, path);
  } catch {
    return { conflict: true };
  }
  if (!current || !versionMatches(expected, { document: current, rawEtag: null })) return { conflict: true };
  const stored = await store.head(path);
  return typeof stored?.etag === "string" && stored.etag !== "" ? { etag: stored.etag } : { conflict: true };
}

/** A note moved in a workspace kept by id. `null` is a workspace not kept that way, whose note moves the old way. */
export async function startKeyedNoteMove(store, scope, source, destination, expectedEtag, privacy) {
  if (store?.keyedLayout !== true) return null;
  const version = await rowVersionOf(store, source, expectedEtag);
  if (version.conflict) return toolError("conflict: the note changed since you read it; re-read and retry");
  return (await startObjectMove(store, scope, source, destination, version.etag, { kind: "note", action: "move_note", privacy })) ?? toolError(NOT_NOW);
}

/**
 * Each move's lookups run this many at a time. A hundred one after another
 * (a tree lookup and a storage probe each) took most of a minute, and a
 * housekeeping run's batch of 100 was cut off at its limit (2026-10-26).
 */
const CHECK_LANES = 10;

/** `work` over every item, `CHECK_LANES` at a time, answers in the items' order. */
async function inLanes(items, work) {
  const answers = [];
  for (let start = 0; start < items.length; start += CHECK_LANES) {
    answers.push(...(await Promise.all(items.slice(start, start + CHECK_LANES).map(work))));
  }
  return answers;
}

/**
 * The checks `toolMoveNote` makes for one note, made for each move of a keyed
 * batch: a source the caller may not see is "not found" whatever it aimed at.
 * The first refusal in the batch's order, or null.
 */
async function keyedBatchRefusal(store, scope, rules, overrides, moves) {
  const present = await inLanes(moves, (move) => probeWithLegacyFallback(store, move.source));
  for (const [index, move] of moves.entries()) {
    if (!canSee(move.source, scope, rules, overrides) || !present[index]) return toolError(`not found: ${move.source}`);
    if (scope !== "private" && visibilityOf(move.destination, rules) !== "team") {
      return writePermissionError(`move destination ${move.destination}`);
    }
    if (scope === "team" && hasOverride(overrides, move.destination)) return writePermissionError("move destination");
  }
  return null;
}

/**
 * A keyed batch's dry run: the same checks, each source's stored version (what
 * the control plane compares the move against) and a destination already
 * taken, in the old preflight's words. Nothing here reads a note's body or its
 * editing history, so a dry run of 100 costs what the move itself does, where
 * the old preflight read every body and timed out (2026-10-26).
 */
export async function planKeyedBatchMove(store, scope, rules, overrides, moves) {
  const refusal = await keyedBatchRefusal(store, scope, rules, overrides, moves);
  if (refusal) return refusal;
  const looked = await inLanes(moves, async (move) => ({
    head: await store.head(move.source),
    taken: await probeWithLegacyFallback(store, move.destination),
  }));
  const lines = [];
  for (const [index, move] of moves.entries()) {
    const { head, taken } = looked[index];
    if (typeof head?.etag !== "string" || head.etag === "") return toolError(`not found: ${move.source}`);
    if (taken) return toolError(`conflict: destination already exists: ${move.destination}`);
    const visibility = narrowerVisibility(effectiveVisibility(move.source, rules, overrides), visibilityOf(move.destination, rules));
    lines.push(`- ${move.source} (etag ${head.etag}) → ${move.destination} [${visibility}]`);
  }
  return toolText(`preflight ok: ${moves.length} moves\n${lines.join("\n")}`);
}

/**
 * A batch of notes moved in one object transaction, all or nothing (SUPA-220). The caller's checks are made here first,
 * as `toolMoveNote` makes them for one note, so a source it may not see is "not found" whatever it aimed at.
 */
export async function startKeyedBatchMove(store, scope, rules, overrides, moves) {
  const refusal = await keyedBatchRefusal(store, scope, rules, overrides, moves);
  if (refusal) return refusal;
  const versions = [];
  const checked = await inLanes(moves, (move) => rowVersionOf(store, move.source, move.expectedSourceEtag || undefined));
  for (const [index, move] of moves.entries()) {
    if (checked[index].conflict) return toolError(`conflict: ${move.source} changed since you read it; re-read and retry`);
    versions.push(checked[index].etag);
  }
  const items = moves.map((move, index) => ({ source: move.source, destination: move.destination, expectedEtag: versions[index] }));
  const batch = await startObjectMoveBatch(store, scope, items, { kind: "note", action: "move_notes", privacy: { rules, overrides } });
  if (batch === null) return toolError(NOT_NOW);
  if (batch.isError === true) return batch;
  return withActivityHint(
    toolText(`moved notes: ${batch.pairs.length}\n` + batch.pairs.map((pair) => `- ${pair.from} → ${pair.to}`).join("\n") + FOLLOWING_LINE),
    { moves: batch.pairs },
  );
}

/** A folder moved in a workspace kept by id. */
export async function startKeyedFolderMove(store, scope, source, destination, privacy, { wholeFolder = false } = {}) {
  return (await startObjectMove(store, scope, source, destination, undefined, { kind: "folder", action: "move_folder", privacy, wholeFolder })) ?? toolError(NOT_NOW);
}

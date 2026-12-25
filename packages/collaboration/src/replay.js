/**
 * Recognizing a replacement that already holds what the document gained.
 *
 * A replacement names the base it was written against, and the exact-base
 * merge keeps every character the document gained since that base as a
 * peer's unseen insertion. That is right for a peer, and wrong for the
 * writer's own typing: an editor that restarts, or a queue that drains late,
 * can send its whole draft against a base from before most of that draft had
 * already reached the document. Merged the ordinary way, everything typed
 * since the base is inserted a second time beside itself, and two such
 * replays interleave into the scrambled copies reported on 2026-09-30.
 *
 * The text is the evidence. When the desired text still contains every
 * character the document gained since the base, the writer had seen them, so
 * the replacement is applied as an edit of the document as it is now. When
 * the desired text only lacks characters the document gained, and adds and
 * removes nothing else, the writer is simply behind and nothing changes.
 * Anything else is a genuine concurrent edit and keeps the exact-base merge.
 */

import * as Y from "yjs";
import { diffTextDetail } from "./textDiff.js";

function visibleStrings(text, visit) {
  for (let item = text._start; item !== null; item = item.right) {
    if (!item.deleted && item.content instanceof Y.ContentString) visit(item, item.content.str);
  }
}

/** For each UTF-16 unit of the current text: gained since the base? */
function gainedSinceBase(current, baseVector, length) {
  // Typed arrays: a note can be megabytes, and a boolean per character in a
  // plain array would cost eight bytes each inside a Worker's memory limit.
  const gained = new Uint8Array(length);
  let index = 0;
  visibleStrings(current.getText("note"), (item, value) => {
    const known = baseVector.get(item.id.client) ?? 0;
    for (let offset = 0; offset < value.length; offset += 1) gained[index + offset] = item.id.clock + offset >= known ? 1 : 0;
    index += value.length;
  });
  return gained;
}

/** Base text indices (UTF-16) that the document has since deleted. */
function deletedSinceBase(base, current) {
  const deletions = Y.createDeleteSetFromStructStore(current.store);
  const deleted = new Set();
  let index = 0;
  visibleStrings(base.getText("note"), (item, value) => {
    for (let offset = 0; offset < value.length; offset += 1) {
      if (Y.isDeleted(deletions, Y.createID(item.id.client, item.id.clock + offset))) deleted.add(index + offset);
    }
    index += value.length;
  });
  return deleted;
}

/**
 * Whether the desired text still holds any run of base text the document has
 * since deleted.
 *
 * Judged per run, like the gained runs below: a character diff will happily
 * "keep" scattered letters of a deleted title ("untitled-2026-09-30") by
 * matching them inside new words, and a title the writer itself retitled is
 * exactly what a replay carries. Only a run mostly kept in one unchanged
 * stretch is text the writer still has.
 */
function keepsDeletedRun(baseText, desired, deleted, diff) {
  const { parts, tier } = diff(baseText, desired);
  // Only a character diff can say a run inside a rewritten line survived it.
  // Coarser, answer as though the writer kept the run, so the exact-base
  // merge keeps the peer's deletion rather than the replacement undoing it.
  if (tier !== "chars") return true;
  const stretch = new Int32Array(baseText.length).fill(-1);
  let index = 0;
  let stretches = 0;
  for (const part of parts) {
    if (part.added) continue;
    if (!part.removed) {
      stretches += 1;
      stretch.fill(stretches, index, index + part.value.length);
    }
    index += part.value.length;
  }
  const marks = new Uint8Array(baseText.length);
  for (const at of deleted) marks[at] = 1;
  return !everyRun(marks, (start, end) => !mostlyInOneStretch(stretch, start, end));
}

/**
 * How to apply `desired`, written against `base`, to `current`.
 *
 * @returns {"unchanged"|"rebase"|null} `unchanged`: the document already holds
 *   everything the replacement says; `rebase`: apply the replacement as a
 *   plain edit of the current text; `null`: a genuine concurrent edit, which
 *   keeps the exact-base merge.
 *
 * `diff` is the caller's `diffTextDetail`, so a replacement that goes on to apply the same diff computes it once
 * (`textDiff.js` `rememberedDiffs`).
 */
export function replayResolution(base, current, desired, diff = diffTextDetail) {
  const currentText = current.getText("note").toString();
  if (currentText === desired) return "unchanged";

  // A peer deleted base text the writer still has. Applying the replacement
  // to the current text would put that text back; the exact-base merge keeps
  // the peer's deletion, so it keeps deciding.
  const deleted = deletedSinceBase(base, current);
  if (deleted.size > 0 && keepsDeletedRun(base.getText("note").toString(), desired, deleted, diff)) return null;

  // Any tier is safe to read here: a gained run the diff reports as removed
  // sets `dropsGained` and sends this to `null`, and one it reports as kept
  // sits in a stretch the writer really did keep. Only the deleted runs above
  // need the character tier.
  const { parts } = diff(currentText, desired);
  const gained = gainedSinceBase(current, Y.decodeStateVector(Y.encodeStateVector(base)), currentText.length);
  // Which unchanged stretch of the diff each current character sits in, or -1
  // when the desired text removes it.
  const stretch = new Int32Array(currentText.length).fill(-1);
  let index = 0;
  let stretches = 0;
  let inserts = false;
  let dropsGained = false;
  let dropsOlder = false;
  for (const part of parts) {
    if (part.added) {
      inserts = true;
      continue;
    }
    if (part.removed) {
      for (let offset = 0; offset < part.value.length; offset += 1) {
        if (gained[index + offset]) dropsGained = true;
        else dropsOlder = true;
      }
    } else {
      stretches += 1;
      stretch.fill(stretches, index, index + part.value.length);
    }
    index += part.value.length;
  }
  if (dropsGained) return !inserts && !dropsOlder ? "unchanged" : null;
  // A second copy of a line the base already had leaves a diff free to read the
  // desired text's one copy as the gained one, and drop the other.
  if (dropsRepeatedLine(base.getText("note").toString(), currentText, desired)) return null;
  // Each gained run must appear in the desired text as that run, rather than
  // as letters the diff borrowed from different words. A peer who typed "big "
  // while an agent rewrote the sentence around it from an older base can have
  // every one of those letters matched somewhere in the agent's new words;
  // applying the agent's text as an edit would then drop the peer's word. A
  // writer replaying its own typing carries each run nearly whole, give or
  // take a corrected typo.
  return everyRun(gained, (start, end) => mostlyInOneStretch(stretch, start, end)) ? "rebase" : null;
}

/**
 * Whether the document gained another copy of a line the base already had, and
 * the desired text holds fewer copies than the document does: the writer had
 * not seen the new one.
 */
function dropsRepeatedLine(baseText, currentText, desired) {
  const before = lineCounts(baseText);
  const after = lineCounts(desired);
  for (const [line, count] of lineCounts(currentText)) {
    const had = before.get(line) ?? 0;
    if (had > 0 && count > had && (after.get(line) ?? 0) < count) return true;
  }
  return false;
}

/** How often each line with a letter or digit in it appears. */
function lineCounts(text) {
  const counts = new Map();
  for (const line of text.split("\n")) {
    if (/[\p{L}\p{N}]/u.test(line)) counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return counts;
}

/** Whether `test` holds for every maximal run of marked indices. */
function everyRun(marks, test) {
  let start = 0;
  while (start < marks.length) {
    if (!marks[start]) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < marks.length && marks[end]) end += 1;
    if (!test(start, end)) return false;
    start = end;
  }
  return true;
}

/** At least four fifths of [start, end) sit in one unchanged stretch. */
function mostlyInOneStretch(stretch, start, end) {
  let longest = 0;
  let length = 0;
  for (let at = start; at < end; at += 1) {
    if (stretch[at] < 0) length = 0;
    else length = at > start && stretch[at] === stretch[at - 1] ? length + 1 : 1;
    longest = Math.max(longest, length);
  }
  return longest * 5 >= (end - start) * 4;
}

/**
 * The lines in which a save differs from the text it replaces, for the step that numbers links (`linkNumbers.js`).
 *
 * Found from the bytes, the old ones a stored piece at a time, and only the lines that differ are decoded. A workspace
 * object has 128 MB for everything it holds, and saving a 4 MB note already comes close to that: whole copies of the
 * old and the new text beside the save's own would restart it more often.
 */

import { isEncryptedNote } from "../encryption/format.js";

/** How far above an edit is looked at, and characters compared at a time. */
const STRIDE = 16_384;
/** Bytes read to see whether a note's front matter says it is sealed. */
export const HEAD_BYTES = 65_536;
const NEWLINE = 10;
const decode = (bytes) => new TextDecoder().decode(bytes);

/** What stands above `at`, as far back as a stride, without the space before it. */
export const aboveIn = (text, at) => text.slice(Math.max(0, at - STRIDE), at).trimEnd();

/** An edit, as both ways of finding one say it. `far`: more stands above it than `above` was read from. */
const editOf = (start, above, before, after, whole) => ({ above, far: start > STRIDE, before, after, whole });

/** The whole lines in which two texts differ. `whole()` answers the new text and where in it those lines start. */
export function editBetween(before, after) {
  const least = Math.min(before.length, after.length);
  let start = 0;
  while (start + STRIDE <= least && before.slice(start, start + STRIDE) === after.slice(start, start + STRIDE)) start += STRIDE;
  while (start < least && before[start] === after[start]) start += 1;
  start = start === 0 ? 0 : before.lastIndexOf("\n", start - 1) + 1;
  let end = 0;
  const room = least - start;
  while (end + STRIDE <= room && before.slice(before.length - end - STRIDE, before.length - end) === after.slice(after.length - end - STRIDE, after.length - end)) end += STRIDE;
  while (end < room && before[before.length - end - 1] === after[after.length - end - 1]) end += 1;
  // Back to the end of a line in both, so neither side holds half of one.
  const newline = end === 0 ? -1 : after.indexOf("\n", after.length - end);
  end = newline === -1 ? 0 : after.length - newline;
  return editOf(start, aboveIn(after, start), before.slice(start, before.length - end), after.slice(start, after.length - end), () => ({ text: after, start }));
}

/** Whether a note that begins with `head` is plain text: not sealed, and nothing that leaves it in doubt. */
function plainHead(head) {
  if (head[0] === 0xef) return false;
  const text = decode(head);
  return !text.startsWith("---") || (text.includes("\n---") && !isEncryptedNote(text));
}

/** The old bytes from `from` to `to`, holding only the pieces they are in. */
function oldBytes(old, from, to) {
  const range = new Uint8Array(to - from);
  let at = 0;
  for (let n = 0; n < old.pieces && at < to; n += 1) {
    const piece = old.piece(n);
    const part = piece.subarray(Math.max(0, from - at), Math.max(0, to - at));
    range.set(part, Math.max(0, at - from));
    at += piece.byteLength;
  }
  return range;
}

/** `editBetween` for a note's stored text (`texStore/objects.js` `beforePut`) and its new bytes; `null` reads it whole. */
export function editOfBytes(old, bytes) {
  if (old.pieces === 0 || bytes.byteLength === 0) return null;
  if (!plainHead(bytes.subarray(0, HEAD_BYTES)) || !plainHead(old.piece(0).subarray(0, HEAD_BYTES))) return null;
  const least = Math.min(old.size, bytes.byteLength);
  let start = 0;
  for (let n = 0, same = true; same && n < old.pieces && start < least; n += 1) {
    const piece = old.piece(n);
    const from = start;
    const stop = Math.min(piece.byteLength, least - from);
    while (start - from < stop && piece[start - from] === bytes[start]) start += 1;
    same = start - from === piece.byteLength;
  }
  start = start === 0 ? 0 : bytes.lastIndexOf(NEWLINE, start - 1) + 1;
  let end = 0;
  const room = least - start;
  for (let n = old.pieces - 1, same = true; same && n >= 0 && end < room; n -= 1) {
    const piece = old.piece(n);
    const from = end;
    const stop = Math.min(piece.byteLength, room - from);
    while (end - from < stop && piece[piece.byteLength - 1 - (end - from)] === bytes[bytes.byteLength - 1 - end]) end += 1;
    same = end - from === piece.byteLength;
  }
  const newline = end === 0 ? -1 : bytes.indexOf(NEWLINE, bytes.byteLength - end);
  end = newline === -1 ? 0 : bytes.byteLength - newline;
  return editOf(
    start,
    aboveIn(decode(bytes.subarray(Math.max(0, start - STRIDE), start)), STRIDE),
    decode(oldBytes(old, start, old.size - end)),
    decode(bytes.subarray(start, bytes.byteLength - end)),
    () => ({ text: decode(bytes), start: decode(bytes.subarray(0, start)).length }),
  );
}

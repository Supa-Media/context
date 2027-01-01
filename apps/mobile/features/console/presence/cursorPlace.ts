// A caret as a place in the shared text. Apart from `sync.ts` so the phone's editor carries this and no sync protocol.
import * as Y from "yjs";
import { fromBase64, toBase64 } from "./sharedDoc";

/**
 * A caret, as a position that survives other people's edits.
 *
 * An offset is a number into a document that is changing underneath it: a peer
 * inserting a paragraph above your caret moves it without telling anybody, so
 * every caret in the room drifts by exactly as much as was typed above it. A
 * relative position names the *character it sits beside* instead, so it stays
 * where the person put it no matter what happens elsewhere.
 *
 * `null` when the position cannot be expressed — an empty document has no
 * character to be relative to — and the caller draws nothing rather than
 * drawing at zero.
 */
export function cursorPosition(text: Y.Text, index: number): string | null {
  try {
    const relative = Y.createRelativePositionFromTypeIndex(text, index);
    return toBase64(Y.encodeRelativePosition(relative));
  } catch {
    return null;
  }
}

/** Encode both ends of a local selection against the current shared text. */
export function cursorPositions(
  text: Y.Text | null,
  anchor: number,
  head: number,
): { anchor: string | null; head: string | null } {
  if (text === null) return { anchor: null, head: null };
  return {
    anchor: cursorPosition(text, anchor),
    head: cursorPosition(text, head),
  };
}

/** Turn a peer's relative position back into an offset in this document. */
export function cursorOffset(encoded: string, doc: Y.Doc): number | null {
  try {
    const relative = Y.decodeRelativePosition(fromBase64(encoded));
    const absolute = Y.createAbsolutePositionFromRelativePosition(relative, doc);
    return absolute ? absolute.index : null;
  } catch {
    return null;
  }
}

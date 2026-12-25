/**
 * Words typed here that the text about to be put on screen has not heard of (SUPA-455).
 *
 * The app draws a keystroke a moment after it is typed, so what comes back from it, or from a live room it filled, can
 * be a letter or a few words behind the editor. Written in as it was, it took those words off the screen, with the
 * cursor still in place and nothing to show for it.
 *
 * What is kept is what was typed since the last text both sides had, put into the text that arrived. The editor is
 * never compared with that text itself: words only the other side has would then read as deleted here, and somebody
 * else's edit would be undone.
 */

import { splitNote, splitForEditing } from "../frontmatter";
import { mergeTyping, movedPlace } from "../../collaboration/unseenWords";
import { hasEveryWord, keepBoth, textEdits } from "../../collaboration/textEdits";

/** Whether `text` is `incoming`, or its body: a phone's editor is given a note without its front matter. */
const isTextOf = (text: string, incoming: string): boolean =>
  text === incoming || (text !== "" && (splitNote(incoming).body === text || splitForEditing(incoming).body === text));

export const linesOf = (text: string): string => text.replace(/\r\n?/g, "\n");

export interface Late {
  /** The text that arrived, with the words typed since put in, its lines ending in `\n`. */
  text: string;
  /** Where a caret at `at` on screen is in it. */
  place: (at: number) => number;
}

/**
 * `incoming` with what was typed in `shown` since they last agreed, or `null` when nothing was.
 *
 * `own` is what this editor held lately, oldest first: the last of them that `incoming` is, is where the two agreed.
 * Failing that it is `agreed`, for a caller that knows. With neither, both texts are kept whole.
 */
export function withLateWords(given: {
  shown: string;
  incoming: string;
  own: readonly string[];
  agreed?: string | null;
}): Late | null {
  // As an editor holds them: its lines end in `\n` alone, whatever the file's do.
  const shown = linesOf(given.shown);
  const incoming = linesOf(given.incoming);
  const own = given.own.map(linesOf);
  const agreed = given.agreed == null ? null : linesOf(given.agreed);
  if (shown === incoming) return null;
  const since = [...own].reverse().find((text) => isTextOf(text, incoming)) ?? agreed;
  if (since === shown) return null;
  // With no common text known, one that nothing was typed on since the app drew it gives way, as it always has.
  if (since === null && shown === own[0]) return null;
  // Its own words can come back from a room joined before: only added to, and all there already, they are not put in twice.
  if (since !== null && !isTextOf(since, incoming) && hasEveryWord(shown, incoming) &&
    textEdits(since, shown).every((edit) => edit.kind === "insert")) return null;
  if (since === null) {
    const { text, gained } = mergeTyping(shown, keepBoth(shown, incoming), shown, true);
    return { text, place: (at) => movedPlace(at, gained) };
  }
  if (isTextOf(since, incoming)) {
    const { text, gained } = mergeTyping(since, incoming, shown, true);
    return { text, place: (at) => movedPlace(at, gained) };
  }
  /*
    The arriving text has moved on from the last one both sides had, so it may already hold some of what was typed
    since: a room this page filled, then changed by somebody else. The part of each typed insert it holds, as a whole
    line, counts as agreed, so it is not put in again (Bug Basher's review of context#2059); the rest is merged.
  */
  const base = heldSince(since, shown, incoming);
  if (base === shown) return null;
  const { text, gained } = mergeTyping(base, incoming, shown, true);
  if (text === incoming && base !== since) return null;
  return { text, place: (at) => movedPlace(at, gained) };
}

/**
 * `since` with the start of each insert typed into `shown` that `incoming` already has. It counts as had when it
 * makes, with the rest of its line, a whole line of `incoming` that follows the same line as here (or starts both).
 * A match anywhere else in the note doesn't count, nor a single character.
 */
function heldSince(since: string, shown: string, incoming: string): string {
  const theirs = incoming.split("\n");
  let base = since;
  // `textEdits` gives each place in the text as the edits before it left it; `base` has their deletes, and only the
  // held part of their inserts.
  let lag = 0;
  for (const edit of textEdits(since, shown)) {
    if (edit.kind === "delete") { lag += edit.count; continue; }
    const at = edit.at + lag;
    const start = base.lastIndexOf("\n", at - 1) + 1;
    const endAt = base.indexOf("\n", at);
    const head = base.slice(start, at);
    const tail = base.slice(at, endAt === -1 ? base.length : endAt);
    const above = start === 0 ? null : base.slice(base.lastIndexOf("\n", start - 2) + 1, start - 1);
    let held = 0;
    theirs.forEach((line, i) => {
      if ((i === 0 ? null : theirs[i - 1]) !== above) return;
      if (line.length < head.length + tail.length || !line.startsWith(head) || !line.endsWith(tail)) return;
      const part = line.slice(head.length, line.length - tail.length);
      if ((part.length > 1 || part.length === edit.text.length) && part.trim() !== "" && edit.text.startsWith(part)) held = Math.max(held, part.length);
    });
    base = base.slice(0, at) + edit.text.slice(0, held) + base.slice(at);
    lag -= edit.text.length - held;
  }
  return base;
}

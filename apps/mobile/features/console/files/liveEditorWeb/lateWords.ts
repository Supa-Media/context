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
import { keepBoth, textEdits } from "../../collaboration/textEdits";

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
    since: a room this page filled, then changed by somebody else. What each typed insert it holds, where it was
    typed, counts as agreed, so it is not put in again. A word counts as there only where it was typed: one that only
    shows up later in somebody else's new words is still put in (Bug Basher's and Torvalds's reviews of context#2059);
    the rest is merged.
  */
  const base = heldSince(since, shown, incoming);
  if (base === shown) return null;
  const { text, gained } = mergeTyping(base, incoming, shown, true);
  if (text === incoming && base !== since) return null;
  return { text, place: (at) => movedPlace(at, gained) };
}

/** Most lengths tried for the part of one insert already there: a long paste is checked at its first ends only. */
const ENDS_TRIED = 200;

/**
 * `since` with the start of each insert typed into `shown` that `incoming` already has. It counts as had where it was
 * typed: from the start of its line, over as many lines as it runs, it is `incoming`'s text from the start of a line
 * a few lines under the same line as here, or at the same line number. All of the insert counts when all of it is
 * there, with the line going on past it or not; a shorter start counts only where the rest of its line follows as it
 * was. A match anywhere else in the note doesn't count, nor a one-character start of a longer insert.
 */
function heldSince(since: string, shown: string, incoming: string): string {
  const starts = [0];
  for (let i = incoming.indexOf("\n"); i !== -1; i = incoming.indexOf("\n", i + 1)) starts.push(i + 1);
  const lineAt = (i: number) => incoming.slice(starts[i], i + 1 < starts.length ? starts[i + 1]! - 1 : incoming.length);
  let base = since;
  // `textEdits` gives each place as the edits before it left it; `base` has their deletes, and only the held part of
  // their inserts.
  let lag = 0;
  for (const edit of textEdits(since, shown)) {
    if (edit.kind === "delete") { lag += edit.count; continue; }
    const at = edit.at + lag;
    const start = base.lastIndexOf("\n", at - 1) + 1;
    const endAt = base.indexOf("\n", at);
    const head = base.slice(start, at);
    const tail = base.slice(at, endAt === -1 ? base.length : endAt);
    const lineNo = base.slice(0, start).split("\n").length - 1;
    const above = start === 0 ? null : base.slice(base.lastIndexOf("\n", start - 2) + 1, start - 1);
    const typed = head + edit.text;
    let held = 0;
    starts.forEach((from, j) => {
      // The line above may have had a few lines put under it since.
      const near = above === null ? j === 0 : [1, 2, 3].some((back) => j - back >= 0 && lineAt(j - back) === above);
      if (!near && j !== lineNo) return;
      let same = 0;
      while (same < typed.length && from + same < incoming.length && typed[same] === incoming[from + same]) same += 1;
      /*
        The whole insert is already there where it was typed, and the line goes on past it: somebody added to it, or
        went on from the word it ends (failures/data-integrity review of 76527ceb). None of it is put in again.
      */
      if (same === typed.length && edit.text.length > held && edit.text.trim() !== "") {
        held = edit.text.length;
        return;
      }
      let tries = 0;
      for (let k = same - head.length; k > held && tries < ENDS_TRIED; k -= 1, tries += 1) {
        const after = from + head.length + k;
        const rest = incoming.slice(after, after + tail.length + 1);
        if (rest !== tail && rest !== `${tail}\n`) continue;
        const part = edit.text.slice(0, k);
        if ((k > 1 || k === edit.text.length) && part.trim() !== "") held = k;
        break;
      }
    });
    base = base.slice(0, at) + edit.text.slice(0, held) + base.slice(at);
    lag -= edit.text.length - held;
  }
  return base;
}

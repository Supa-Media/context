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

/** The length of the text both strings start with. */
function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/** The length of the text both strings end with. */
function sharedEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

/** The insert, and its words without trailing spaces or line ends when those came after them. */
function insertsOf(text: string): string[] {
  const trimmed = text.trimEnd();
  return trimmed !== text && trimmed !== "" ? [text, trimmed] : [text];
}

/** Whether two parts of a line are the same up to about one changed letter or word. */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const shared = start + end;
  return shared >= 1 && shared * 2 >= Math.min(a.length, b.length);
}

/** Whether `before` is where `head` was: the same text, or what somebody changed it to. */
function headMatches(before: string, head: string): boolean {
  if (head === "" || before === "") return before === head;
  if (before.startsWith(head)) {
    // Somebody put a word in at the caret before what was typed; more than one word is somebody else's sentence.
    const gap = before.slice(head.length).trim();
    return gap === "" || !/\s/.test(gap);
  }
  return head.startsWith(before) || alike(before, head);
}

/** Whether `after` is where `tail` was: the same text, what somebody changed it to, or what is left of it. */
function tailMatches(after: string, tail: string): boolean {
  if (tail === "") return after === "";
  return after.startsWith(tail) || tail.startsWith(after) || alike(after, tail);
}

const WORD = /[\p{L}\p{N}]/u;

/**
 * Whether the arriving `lines` from line `j` already hold an `insert` that runs over several lines (pressing Enter
 * and typing a new line, or more than one). The first part stands on that line after `head` (which may have been
 * changed), the lines between stand whole, and the last part carries `tail` after it (CTO review of 732e97f89).
 */
function alreadyAcrossLines(head: string, insert: string, tail: string, lines: readonly string[], j: number): boolean {
  const parts = insert.split("\n");
  const last = j + parts.length - 1;
  if (last >= lines.length) return false;
  const first = parts[0]!;
  const anchor = lines[j]!;
  if (!anchor.endsWith(first)) return false;
  if (!headMatches(anchor.slice(0, anchor.length - first.length), head)) return false;
  for (let k = 1; k < parts.length - 1; k += 1) {
    if (lines[j + k] !== parts[k]) return false;
  }
  const end = parts[parts.length - 1]!;
  const lastLine = lines[last]!;
  if (!lastLine.startsWith(end)) return false;
  const after = lastLine.slice(end.length);
  if (tail === "") return after === "";
  return tailMatches(after, tail);
}

/**
 * Whether `lines[j]`, or the lines from it when `insert` runs over them, already hold `insert`, typed at `head`
 * before it and `tail` after it on its line. What was typed counts where it was typed: at the start of the line
 * under the same head, or at the end of the line under the same tail when somebody changed the head before it;
 * trailing spaces or a line end may be gone, leaving its words.
 */
function alreadyInLine(head: string, insert: string, tail: string, lines: readonly string[], j: number): boolean {
  const line = lines[j]!;
  const typed = head + insert + tail;
  for (const part of insertsOf(insert)) {
    if (part.trim() === "") continue;
    if (part.includes("\n")) {
      if (alreadyAcrossLines(head, part, tail, lines, j)) return true;
      continue;
    }
    if (sharedStart(typed, line) >= head.length + part.length) return true;
    const suffix = typed.length - head.length;
    if (sharedEnd(typed, line) >= suffix && headMatches(line.slice(0, line.length - suffix), head)) return true;
    for (let at = line.indexOf(part); at !== -1; at = line.indexOf(part, at + 1)) {
      const after = line.slice(at + part.length);
      // A word is only a word where it stands in the line, not letters inside somebody else's word.
      if (WORD.test(part[0]!) && at > 0 && WORD.test(line[at - 1]!)) continue;
      if (WORD.test(part[part.length - 1]!) && after !== "" && WORD.test(after[0]!)) continue;
      const before = line.slice(0, at);
      // The head before it, unchanged (or changed), or the tail after it when the head was rewritten.
      if (headMatches(before, head) || (tail !== "" && tailMatches(after, tail))) return true;
    }
  }
  return false;
}

/**
 * The line in `lines` where the caret's own line went: the same line number when it still holds that line, or a line
 * a few lines under the same line above when somebody put lines before it (F1 of the CTO review, SUPA-455). A line
 * that only looks like the caret's line (a repeated line or one ending with the same word) is never chosen.
 */
function caretLineOf(
  head: string,
  insert: string,
  tail: string,
  lines: readonly string[],
  lineNo: number,
  above: string | null,
): number {
  const base = head + tail;
  const firstTyped = insert.split("\n")[0]!;
  const holdsCaretLine = (line: string): boolean => {
    if (line === base || line === head + insert + tail) return true;
    if (alreadyInLine(head, insert, tail, [line], 0)) return true;
    if (head !== "" && line.startsWith(head)) return true;
    if (firstTyped !== "" && line.startsWith(firstTyped)) return true;
    if (head === "" && tail === "" && line !== "" && insert.startsWith(line)) return true;
    return false;
  };
  if (above === null) {
    if (lineNo >= 0 && lineNo < lines.length && holdsCaretLine(lines[lineNo]!)) return lineNo;
    if (lines.length > 0 && holdsCaretLine(lines[0]!)) return 0;
    return -1;
  }
  const occurrences: number[] = [];
  lines.forEach((line, m) => {
    if (line === above) occurrences.push(m);
  });
  occurrences.sort((a, b) => Math.abs(a - (lineNo - 1)) - Math.abs(b - (lineNo - 1)) || a - b);
  for (const m of occurrences) {
    for (let back = 1; back <= 3; back += 1) {
      const j = m + back;
      if (j < lines.length && holdsCaretLine(lines[j]!)) return j;
    }
  }
  if (lineNo >= 0 && lineNo < lines.length && holdsCaretLine(lines[lineNo]!)) return lineNo;
  return -1;
}

/**
 * `since` with the start of each insert typed into `shown` that `incoming` already has. It counts as had on the
 * line where it was typed (the same line number, or a few lines under the same line above): from the start of that
 * line, over as many lines as it runs, or where the line already holds the same words at their anchor. All of the
 * insert counts when all of it is there, with the line going on past it or not, or when the same words are already
 * on the line with the head before or the tail after them changed; a shorter start counts only where the rest of
 * its line follows as it was. A match anywhere else in the note doesn't count, nor a one-character start of a longer
 * insert.
 */
function heldSince(since: string, shown: string, incoming: string): string {
  const starts = [0];
  for (let i = incoming.indexOf("\n"); i !== -1; i = incoming.indexOf("\n", i + 1)) starts.push(i + 1);
  const lines = starts.map((from, i) => incoming.slice(from, i + 1 < starts.length ? starts[i + 1]! - 1 : incoming.length));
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
    const j = caretLineOf(head, edit.text, tail, lines, lineNo, above);
    if (j !== -1) {
      const from = starts[j]!;
      /*
        The whole insert is already on the line where it was typed, with somebody else's change before or after it
        on that line (CTO and failures/data-integrity reviews of e5c247ba1). None of it is put in again.
      */
      if (edit.text.length > held && edit.text.trim() !== "" && alreadyInLine(head, edit.text, tail, lines, j)) {
        held = edit.text.length;
      } else {
        let same = 0;
        while (same < typed.length && from + same < incoming.length && typed[same] === incoming[from + same]) same += 1;
        /*
          The whole insert is already there where it was typed, and the line goes on past it: somebody added to it, or
          went on from the word it ends (failures/data-integrity review of 76527ceb). None of it is put in again.
        */
        if (same === typed.length && edit.text.length > held && edit.text.trim() !== "") {
          held = edit.text.length;
        } else {
          let tries = 0;
          for (let k = same - head.length; k > held && tries < ENDS_TRIED; k -= 1, tries += 1) {
            const after = from + head.length + k;
            const rest = incoming.slice(after, after + tail.length + 1);
            if (rest !== tail && rest !== `${tail}\n`) continue;
            const part = edit.text.slice(0, k);
            if ((k > 1 || k === edit.text.length) && part.trim() !== "") held = k;
            break;
          }
        }
      }
    }
    base = base.slice(0, at) + edit.text.slice(0, held) + base.slice(at);
    lag -= edit.text.length - held;
  }
  return base;
}

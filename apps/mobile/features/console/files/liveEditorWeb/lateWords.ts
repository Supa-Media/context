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
import { keepBoth, shortestScript, type Step } from "../../collaboration/textEdits";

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

type WordEdit =
  | { kind: "insert"; at: number; text: string }
  | { kind: "delete"; at: number; count: number };

function wordTokensOf(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

const WORD_LIMIT = 1000;

/** Whole-word edits from `from` to `to`, anchored in `from`. */
function wordEdits(from: string, to: string): WordEdit[] {
  if (from === to) return [];
  const fromTokens = wordTokensOf(from);
  const toTokens = wordTokensOf(to);
  const script: Step[] = shortestScript(fromTokens, toTokens, WORD_LIMIT) ?? [
    { kind: "delete", text: from },
    { kind: "insert", text: to },
  ];
  const edits: WordEdit[] = [];
  let pos = 0;
  let pendingDeleteAt: number | null = null;
  for (const part of script) {
    if (part.kind === "equal") {
      pos += part.text.length;
      pendingDeleteAt = null;
    } else if (part.kind === "delete") {
      const previous = edits[edits.length - 1];
      if (previous?.kind === "delete" && previous.at + previous.count === pos) {
        previous.count += part.text.length;
        pendingDeleteAt = previous.at;
      } else {
        edits.push({ kind: "delete", at: pos, count: part.text.length });
        pendingDeleteAt = pos;
      }
      pos += part.text.length;
    } else {
      const at = pendingDeleteAt ?? pos;
      const previous = edits[edits.length - 1];
      if (previous?.kind === "insert" && previous.at === at) previous.text += part.text;
      else edits.push({ kind: "insert", at, text: part.text });
    }
  }
  return edits;
}

/** Typed inserts in `from`'s coordinates, one per anchor in order. */
function insertsOfEdits(edits: readonly WordEdit[]): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  for (const edit of edits) {
    if (edit.kind !== "insert" || edit.text.trim() === "") continue;
    const last = out[out.length - 1];
    if (last && last.at === edit.at) last.text += edit.text;
    else out.push({ at: edit.at, text: edit.text });
  }
  return out;
}

const WORD = /[\p{L}\p{N}]/u;

function typedCandidates(typed: string): string[] {
  const out = [typed];
  const trimmed = typed.replace(/\s+$/u, "");
  if (trimmed !== "" && trimmed !== typed) out.push(trimmed);
  return out;
}

/** Whether replacing `hunk.from..hunk.to` with `text` carries the typed insert at the hunk's start or end. */
function hunkCarries(hunk: { from: number; to: number; text: string }, anchor: number, typed: string): boolean {
  if (typed.trim() === "") return false;
  const candidates = typedCandidates(typed);
  const prefix = (text: string) => candidates.some((cand) => text.startsWith(cand));
  const suffix = (text: string) =>
    candidates.some((cand) => {
      if (!text.endsWith(cand)) return false;
      const before = text.length > cand.length ? text[text.length - cand.length - 1]! : "";
      const startsWord = WORD.test(cand[0]!);
      return before === "" || !startsWord || !WORD.test(before);
    });
  if (hunk.from === hunk.to) return hunk.from === anchor && (prefix(hunk.text) || suffix(hunk.text));
  if (hunk.from === anchor && prefix(hunk.text)) return true;
  if (hunk.to === anchor && suffix(hunk.text)) return true;
  return false;
}

/**
 * `since` with the start of each typed insert that the arriving delta at the same anchor carries. The deltas are
 * whole-word edits from the same known base `since` to `shown` and to `incoming`; no fuzzy matching, nearby-line
 * search or lookdown. Every other typed insert is left for mergeTyping to put once at its anchor mapped through the
 * peer's edits.
 */
function heldSince(since: string, shown: string, incoming: string): string {
  const typedInserts = insertsOfEdits(wordEdits(since, shown));
  const arrivingEdits = wordEdits(since, incoming);
  const insertsByAnchor = new Map<number, string>();
  const deletes: { at: number; count: number }[] = [];
  for (const edit of arrivingEdits) {
    if (edit.kind === "insert") insertsByAnchor.set(edit.at, (insertsByAnchor.get(edit.at) ?? "") + edit.text);
    else deletes.push({ at: edit.at, count: edit.count });
  }
  const hunks: { from: number; to: number; text: string }[] = [];
  const used = new Set<number>();
  for (const del of deletes) {
    hunks.push({ from: del.at, to: del.at + del.count, text: insertsByAnchor.get(del.at) ?? "" });
    used.add(del.at);
  }
  for (const [at, text] of insertsByAnchor) if (!used.has(at)) hunks.push({ from: at, to: at, text });
  let base = since;
  let shift = 0;
  for (const insert of typedInserts) {
    let held = hunks.some((hunk) => hunkCarries(hunk, insert.at, insert.text)) ? insert.text : "";
    if (held === "") {
      // The arriving room may hold only the start of what was typed (for example the peer's line stops part-way
      // through the same word, and this person went on typing). Hold that exact prefix so the rest goes in after it.
      for (const hunk of hunks) {
        if (hunk.from === insert.at && hunk.to === insert.at && hunk.text.trim() !== "" && insert.text.startsWith(hunk.text)) {
          held = hunk.text;
          break;
        }
      }
    }
    if (held === "") continue;
    const at = insert.at + shift;
    base = base.slice(0, at) + held + base.slice(at);
    shift += held.length;
  }
  return base;
}

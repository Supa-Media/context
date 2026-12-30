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
import { keepBoth, shortestScript, textEdits, type Step } from "../../collaboration/textEdits";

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
  const text = mergeLateWords(since, shown, incoming);
  if (text === incoming && base !== since) return null;
  return { text, place: (at) => movedPlace(at, textEdits(shown, text)) };
}

type WordEdit =
  | { kind: "insert"; at: number; text: string }
  | { kind: "delete"; at: number; count: number };

function wordTokensOf(text: string): string[] {
  return text.match(/\s|[^\s]+/g) ?? [];
}

const WORD_LIMIT = 1000;

/** A contiguous run of whole tokens: where `needle` appears in `haystack`, or -1. */
function findTokens(haystack: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0) return 0;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    let same = true;
    for (let j = 0; j < needle.length && same; j += 1) same = haystack[i + j] === needle[j];
    if (same) return i;
  }
  return -1;
}

function editsOfScript(script: readonly Step[], offset: number): WordEdit[] {
  const edits: WordEdit[] = [];
  let pos = offset;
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

/** Whole-word edits from `from` to `to`, anchored in `from`. */
function wordEdits(from: string, to: string): WordEdit[] {
  if (from === to) return [];
  const fromTokens = wordTokensOf(from);
  const toTokens = wordTokensOf(to);
  // The edit distance is at least the difference in token counts. Avoid building the entire
  // quadratic search trace just to learn that a large paste exceeds the limit.
  const script = Math.abs(fromTokens.length - toTokens.length) > WORD_LIMIT ? null : shortestScript(fromTokens, toTokens, WORD_LIMIT);
  if (script) return editsOfScript(script, 0);
  /*
    Past WORD_LIMIT (for example a pasted block of several hundred words), the search gives up. Keep what the two
    texts share aligned instead of replacing the whole text, which would duplicate a held paste: first a whole side
    that appears verbatim in the other (a paste beside the peer's prepended, appended or edited text), then replace
    the changed text as a whole.
  */
  const fromText = fromTokens.join("");
  const toText = toTokens.join("");
  const inside = findTokens(toTokens, fromTokens);
  if (inside !== -1) {
    const edits: WordEdit[] = [];
    const before = toTokens.slice(0, inside).join("");
    const after = toTokens.slice(inside + fromTokens.length).join("");
    if (before !== "") edits.push({ kind: "insert", at: 0, text: before });
    if (after !== "") edits.push({ kind: "insert", at: fromText.length, text: after });
    if (edits.length > 0) return edits;
  }
  const wraps = findTokens(fromTokens, toTokens);
  if (wraps !== -1) {
    const edits: WordEdit[] = [];
    const before = fromTokens.slice(0, wraps).join("");
    const after = fromTokens.slice(wraps + toTokens.length).join("");
    if (before !== "") edits.push({ kind: "delete", at: 0, count: before.length });
    if (after !== "") edits.push({ kind: "delete", at: before.length + toText.length, count: after.length });
    if (edits.length > 0) return edits;
  }
  return [
    { kind: "delete", at: 0, count: fromText.length },
    { kind: "insert", at: 0, text: toText },
  ];
}

/** One whole-word change in the base text's coordinates: a delete of `count` letters and/or inserted `text`. */
interface WordChange {
  at: number;
  count: number;
  text: string;
}

/** One arriving edit from the base text: replacing `from..to` with `text` (a pure insert when `from === to`). */
interface Hunk {
  from: number;
  to: number;
  text: string;
  /** Where this hunk starts in `incoming`. */
  mappedStart: number;
}

/**
 * The changes in `from`'s coordinates, one per anchor in order. An insert paired with a delete at the same anchor is
 * one replacement: holding its inserted text without the paired delete would leave both the old and new text in the
 * base and mangle the arriving peer's text.
 */
function changesOf(edits: readonly WordEdit[]): WordChange[] {
  const byAnchor = new Map<number, { count: number; text: string }>();
  for (const edit of edits) {
    const change = byAnchor.get(edit.at) ?? { count: 0, text: "" };
    if (edit.kind === "delete") change.count += edit.count;
    else change.text += edit.text;
    byAnchor.set(edit.at, change);
  }
  return [...byAnchor.entries()].map(([at, change]) => ({ at, ...change })).sort((a, b) => a.at - b.at);
}

/** The arriving edits from the base text as hunks, in order, with where each starts in `incoming`. */
function hunksOf(edits: readonly WordEdit[]): Hunk[] {
  const changes = changesOf(edits);
  let shift = 0;
  return changes.map((change) => {
    const hunk: Hunk = { from: change.at, to: change.at + change.count, text: change.text, mappedStart: change.at + shift };
    shift += change.text.length - change.count;
    return hunk;
  });
}

const WORD = /[\p{L}\p{N}]/u;

function typedCandidates(typed: string): string[] {
  const out = [typed];
  const trimmed = typed.replace(/\s+$/u, "");
  if (trimmed !== "" && trimmed !== typed) out.push(trimmed);
  return out;
}

/**
 * Compare only two inserts occupying the SAME base interval. A peer can have received a paste and
 * continued a word inside it, or inserted a word between two typed words. Ordinary prefix and suffix
 * tests miss both. Require the ordered tokens on both sides of the edit, including all whitespace.
 * Never search another line for matching words. A different phrase sharing its first and last word
 * ("call Sam" vs "call mom, then ask Sam") must still survive as a separate edit.
 */
function carriesEditedInsert(typed: string, arrived: string): boolean {
  const mine = wordTokensOf(typed);
  const theirs = wordTokensOf(arrived);
  if (mine.length === theirs.length) {
    // Each token stays in its original slot. A continued word still contains the entire original word.
    return mine.every((word, index) => {
      const other = theirs[index]!;
      return other === word || (WORD.test(word) && (other.startsWith(word) || other.toLowerCase() === word.toLowerCase()));
    });
  }
  // One intervening word and separator. Check both ends so unrelated lines cannot take the insert.
  if (theirs.length !== mine.length + 2) return false;
  let i = 0;
  while (i < mine.length && mine[i] === theirs[i]) i++;
  if (i < 2 || i >= mine.length || !WORD.test(mine[i - 2]!) || !WORD.test(mine[i]!)) return false;
  if (!/^[ \t]$/.test(mine[i - 1]!) || !WORD.test(theirs[i]!) || !/^[ \t]$/.test(theirs[i + 1]!)) return false;
  return mine.slice(i).every((word, offset) => word === theirs[i + offset + 2]);
}

/**
 * Two inserts can contain the same block with different words inside. Preserve the common
 * leading and trailing runs once and both competing phrases. Only split at whitespace,
 * so this cannot peel a fragment off an unrelated word or change the order of peer text.
 */
function pairedBlock(mine: string, theirs: string): string | null {
  const local = wordTokensOf(mine);
  const remote = wordTokensOf(theirs);
  const n = Math.min(local.length, remote.length);
  let front = 0;
  while (front < n && local[front] === remote[front]) front++;
  let back = 0;
  while (back < n - front && local[local.length - 1 - back] === remote[remote.length - 1 - back]) back++;
  if (!front || !back || !/\s/.test(local[front - 1]!) || !/\s/.test(local[local.length - back]!)) return null;
  const left = local.slice(front, local.length - back).join("");
  const right = remote.slice(front, remote.length - back).join("");
  if (!left.trim() || !right.trim()) return null;
  return local.slice(0, front).join("") + left + " " + right + local.slice(local.length - back).join("");
}

/** Whether replacing `hunk.from..hunk.to` with `text` carries the typed insert at the hunk's start or end. */
function hunkCarries(hunk: Hunk, anchor: number, count: number, typed: string): boolean {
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
  if (hunk.from === anchor && hunk.to === anchor + count && carriesEditedInsert(typed, hunk.text)) return true;
  if (hunk.from === hunk.to) return hunk.from === anchor && (prefix(hunk.text) || suffix(hunk.text));
  if (hunk.from === anchor && hunk.to === anchor + count) return prefix(hunk.text) || suffix(hunk.text);
  if (hunk.from === anchor && prefix(hunk.text)) return true;
  if (hunk.to === anchor && suffix(hunk.text)) return true;
  return false;
}

/** The start of a typed change that the arriving delta at the same anchor already carries (whole, or its start). */
function heldTextOf(change: WordChange, hunks: readonly Hunk[]): string {
  if (change.text.trim() === "") return "";
  if (hunks.some((hunk) => hunkCarries(hunk, change.at, change.count, change.text))) return change.text;
  // The arriving room may hold only the start of what was typed (for example the peer's line stops part-way
  // through the same word, and this person went on typing). Hold that exact prefix so the rest goes in after it.
  for (const hunk of hunks) {
    if (
      hunk.from === change.at &&
      hunk.to === change.at + change.count &&
      hunk.text.trim() !== "" &&
      change.text.startsWith(hunk.text)
    ) {
      return hunk.text;
    }
  }
  return "";
}

/**
 * `since` with each typed change that the arriving delta at the same anchor carries. The deltas are whole-word edits
 * from the same known base `since` to `shown` and to `incoming`; no fuzzy matching, nearby-line search or lookdown.
 * Held replacements carry their paired delete too, so the old text is not left beside the new. Exported so the
 * seeded property tests can confirm the hold path is exercised.
 */
export function heldSince(since: string, shown: string, incoming: string): string {
  const typedChanges = changesOf(wordEdits(since, shown));
  const hunks = hunksOf(wordEdits(since, incoming));
  let base = since;
  let shift = 0;
  for (const change of typedChanges) {
    const held = heldTextOf(change, hunks);
    if (held === "") continue;
    const at = change.at + shift;
    base = base.slice(0, at) + held + base.slice(at + change.count);
    shift += held.length - change.count;
  }
  return base;
}

/** Where the boundary at `p` in the base falls in `incoming`, for words typed at `p`. */
function mapPoint(p: number, hunks: readonly Hunk[]): number {
  let shift = 0;
  for (const hunk of hunks) {
    const oldLength = hunk.to - hunk.from;
    if (hunk.to < p) {
      shift += hunk.text.length - oldLength;
      continue;
    }
    if (hunk.to === p) {
      if (hunk.from === hunk.to) return hunk.mappedStart;
      return hunk.mappedStart + hunk.text.length;
    }
    if (hunk.from < p && p < hunk.to) return hunk.mappedStart;
    if (hunk.from === p) return hunk.mappedStart;
    break;
  }
  return p + shift;
}

/** Where the unchanged base letter at `p` falls in `incoming`. */
function mapLetter(p: number, hunks: readonly Hunk[]): number {
  let shift = 0;
  for (const hunk of hunks) {
    if (hunk.to <= p) shift += hunk.text.length - (hunk.to - hunk.from);
    else break;
  }
  return p + shift;
}

/** The parts of `a..b` in the base that no arriving hunk replaced or split. */
function unchangedParts(a: number, b: number, hunks: readonly Hunk[]): { from: number; to: number }[] {
  const parts: { from: number; to: number }[] = [];
  let cursor = a;
  for (const hunk of hunks) {
    if (hunk.to <= a) continue;
    if (hunk.from >= b) break;
    if (hunk.from === hunk.to) {
      if (hunk.from > cursor) parts.push({ from: cursor, to: hunk.from });
      continue;
    }
    const from = Math.max(hunk.from, a);
    const to = Math.min(hunk.to, b);
    if (from > cursor) parts.push({ from: cursor, to: from });
    if (to > cursor) cursor = to;
  }
  if (cursor < b) parts.push({ from: cursor, to: b });
  return parts;
}

/**
 * `incoming` with the typed changes the arriving delta does not carry put in at their anchors mapped through the
 * arriving hunks. Every arriving hunk is kept, replacements keep their whole inserted text, and typed changes inside a
 * peer's replacement are placed beside it rather than dropped or split.
 */
function mergeLateWords(since: string, shown: string, incoming: string): string {
  const changes = changesOf(wordEdits(since, shown));
  const hunks = hunksOf(wordEdits(since, incoming));
  const ops: { at: number; deleteCount: number; text: string; order: number }[] = [];
  let order = 0;
  const add = (at: number, deleteCount: number, text: string) => {
    if (deleteCount === 0 && text === "") return;
    ops.push({ at, deleteCount, text, order: order++ });
  };
  for (const change of changes) {
    const held = heldTextOf(change, hunks);
    if (held !== "" && held === change.text) continue;
    if (held !== "") {
      const hunk = hunks.find(
        (h) => h.from === change.at && h.to === change.at + change.count && h.text.trim() !== "" && change.text.startsWith(h.text),
      );
      if (hunk) {
        add(hunk.mappedStart, hunk.text.length, change.text);
        continue;
      }
    }
    const a = change.at;
    const b = change.at + change.count;
    const typed = change.text;
    if (change.count === 0) {
      const insert = hunks.find((h) => h.from === a && h.to === a);
      const combined = insert && pairedBlock(typed, insert.text);
      if (insert && combined) add(insert.mappedStart, insert.text.length, combined);
      else if (typed !== "") add(mapPoint(a, hunks), 0, typed);
      continue;
    }
    // Both edited the same word. Keep changes on separate letters of that word together, e.g.
    // old -> new and old -> older become newer. Conflicting whole words stay separate.
    const peer = hunks.find((h) => h.from === a && h.to === b);
    const original = since.slice(a, b);
    if (peer && /^\S+$/.test(original) && /^\S+$/.test(typed) && /^\S+$/.test(peer.text)) {
      const local = textEdits(original, typed);
      const remote = textEdits(original, peer.text);
      const removed = (edits: typeof local) => edits.some((edit) => edit.kind === "delete");
      const result = removed(local) && removed(remote)
        ? typed + " " + peer.text
        : mergeTyping(original, remote, local, true).text;
      add(peer.mappedStart, peer.text.length, result);
      continue;
    }
    const overlaps = hunks.some((h) => h.from < b && h.to > a && !(h.from === a && h.to === a));
    if (!overlaps) {
      const at = mapLetter(a, hunks);
      add(at, b - a, typed);
      continue;
    }
    if (typed !== "") add(mapPoint(a, hunks), 0, typed);
    for (const part of unchangedParts(a, b, hunks)) add(mapLetter(part.from, hunks), part.to - part.from, "");
  }
  if (ops.length === 0) return incoming;
  const sorted = [...ops].sort((x, y) => x.at - y.at || x.order - y.order);
  const groups: { at: number; deleteCount: number; text: string }[] = [];
  for (const op of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.at === op.at) {
      last.deleteCount = Math.max(last.deleteCount, op.deleteCount);
      last.text += op.text;
    } else groups.push({ at: op.at, deleteCount: op.deleteCount, text: op.text });
  }
  let text = incoming;
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const group = groups[i]!;
    text = text.slice(0, group.at) + group.text + text.slice(group.at + group.deleteCount);
  }
  return text;
}

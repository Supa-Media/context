import * as Y from "yjs";
import { documentIdOf, holdsDocument } from "../console/collaboration/offlineDraft";
import { validRecord } from "../console/collaboration/record";
import { fromBase64 } from "../console/presence/sharedDoc";
import type { Draft } from "./cache";
import { alignLines } from "./merge";

/**
 * A device draft that live sync has overtaken (SUPA-456).
 *
 * A new note is first saved whole, with its typing kept as a draft, and then
 * joins live sync, which keeps typing in a record of its own. From there the
 * draft stands still while the record goes on. Offered on reopening, it was an
 * older copy of the person's own words under the name "Yours", and "Keep mine"
 * wrote it over the newer ones.
 *
 * So once a note has a record, the record is what this device typed, and the
 * draft counts only for words found nowhere else: not in the record, not in
 * the note as stored, and not in the text the note joined live sync with
 * (`took`). A word that was in `took` and is gone from the record was deleted
 * by the person, and must not come back.
 *
 * Without `took` (a draft an older app left, or a hand-over that never ran),
 * a word the person corrected afterwards looks like a word found nowhere else.
 * The corrections that lose no letter are recognised by themselves.
 */

/** What a note's sync record says was typed on this device. */
export interface RecordWords {
  documentId: string | null;
  /** The shared version `text` is of, or was typed on. */
  etag: string | null;
  text: string;
  /** Some of it is not confirmed by the server yet. */
  unsent: boolean;
  /** The editor's text as the note joined live sync, while the record still says. */
  took?: string;
}

/** The words in a stored record, sent or not; `null` when it holds no text of the note. */
export function recordWordsIn(raw: string | null): RecordWords | null {
  if (raw === null) return null;
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!validRecord(record)) return null;
  const { documentId, recovery } = record;
  if (recovery !== undefined) {
    const took = recovery.adopt?.text;
    return { documentId, etag: recovery.baseEtag ?? null, text: recovery.desired, unsent: true, ...(typeof took === "string" ? { took } : {}) };
  }
  if (!holdsDocument(record.snapshot)) return null;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, fromBase64(record.snapshot));
    return { documentId, etag: record.etag, text: doc.getText("note").toString(), unsent: record.pending.length > 0 };
  } catch {
    return null;
  } finally {
    doc.destroy();
  }
}

/** Each word with the space after it. */
const wordsOf = (text: string): string[] => text.match(/\S+\s*/g) ?? [];

/**
 * For each word of `draft`, the word of `text` it is, or -1.
 *
 * Words are lined up in order, and one matched alone, away from every other
 * match, does not count: a lost "the" is not found because some later sentence
 * has one. It counts at the start or end of both texts, or beside another
 * match with at most one word between. A word wrongly left out here is shown
 * twice; one wrongly counted could be lost, so the rule stays narrow. The word being typed when the draft was written
 * down is the longer word standing in its place.
 */
function placesIn(draft: string[], text: string[]): number[] {
  const own = draft.map((word) => word.trimEnd());
  const other = text.map((word) => word.trimEnd());
  const at = own.map(() => -1);
  // Too far apart to line up: nothing is known to be there, so the draft is kept.
  for (const [i, j] of alignLines(own, other) ?? []) at[i] = j;
  for (let i = 0; i < own.length; i += 1) {
    const next = i === 0 ? 0 : at[i - 1] + 1;
    // A longer number could be a different amount, even at the end of a draft.
    if (at[i] === -1 && (i === 0 || next > 0) && !/\s$/.test(draft[i]) &&
        !/\p{N}/u.test(own[i]) && other[next]?.startsWith(own[i]) === true) at[i] = next;
  }
  if (own.length === 1) return at;
  const matched = at.flatMap((j, i) => (j === -1 ? [] : [i]));
  // Beside another match in one text, with at most one word between them in the other.
  const near = (i: number, k: number | undefined) => {
    if (k === undefined) return false;
    const gaps = [Math.abs(k - i) - 1, Math.abs(at[k] - at[i]) - 1];
    return Math.min(...gaps) === 0 && Math.max(...gaps) <= 1;
  };
  const out = own.map(() => -1);
  matched.forEach((i, n) => {
    // The first words of both texts, or the last of both, stand in the same place.
    const atAnEnd = (i === 0 && at[i] === 0) || (i === own.length - 1 && at[i] === other.length - 1);
    if (atAnEnd || near(i, matched[n - 1]) || near(i, matched[n + 1])) out[i] = at[i];
  });
  return out;
}

/**
 * Whether `now` is `typed` corrected: another case or other punctuation, two
 * neighbouring letters swapped, or one letter put in. Never a letter taken
 * out: that is also what typing lost as live sync took over looks like
 * (SUPA-455), and the draft may hold the only whole copy. Numbers must match.
 */
function corrects(now: string, typed: string): boolean {
  const bare = (word: string) => word.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  const a = bare(typed);
  const b = bare(now);
  if (a === "" || b === "") return false;
  // A decimal point or minus sign may be the only difference between two amounts.
  if (/\p{N}/u.test(a + b)) return now === typed;
  if (a === b) return true;
  let same = 0;
  while (same < a.length && a[same] === b[same]) same += 1;
  if (a.length === b.length) return a[same] === b[same + 1] && a[same + 1] === b[same] && a.slice(same + 2) === b.slice(same + 2);
  return b.length === a.length + 1 && a.slice(same) === b.slice(same + 1);
}

/** `places`, with each word that was corrected where it stood, between the same neighbours. */
function correctedIn(draft: string[], text: string[], places: number[]): number[] {
  // In a two-word draft the only exact neighbour of a correction is isolated,
  // so placesIn intentionally discarded it. Restore the pair only when both
  // texts have exactly two words in the same order; otherwise a coincidental
  // match elsewhere could hide words that exist only in the draft.
  if (draft.length === 2 && text.length === 2) {
    const typed = draft.map((word) => word.trimEnd());
    const now = text.map((word) => word.trimEnd());
    if ((typed[0] === now[0] && corrects(now[1], typed[1])) ||
        (typed[1] === now[1] && corrects(now[0], typed[0]))) return [0, 1];
  }
  return places.map((at, i) => {
    if (at !== -1 || draft.length < 2) return at;
    const before = i === 0 ? null : places[i - 1];
    const after = i + 1 === places.length ? null : places[i + 1];
    if (before === -1 || after === -1) return -1;
    const j = before !== null ? before + 1 : after! - 1;
    if (after !== null && after !== j + 1) return -1;
    return text[j] !== undefined && corrects(text[j].trimEnd(), draft[i].trimEnd()) ? j : -1;
  });
}

/** `text` with the words of `draft` that none of `held` has put in where they were typed, or `null` when there are none. */
export function withOnlyCopies(text: string, draft: string, held: readonly string[], corrections = false): string | null {
  const typed = wordsOf(draft);
  const placed = (one: string[]) => (corrections ? correctedIn(typed, one, placesIn(typed, one)) : placesIn(typed, one));
  const found = held.map((one) => placed(wordsOf(one)));
  const only = typed.map((_, i) => found.every((places) => places[i] === -1));
  if (!only.includes(true)) return null;

  const into = wordsOf(text);
  const places = placed(into);
  const after = new Map<number, string[]>();
  let last = -1;
  typed.forEach((word, i) => {
    if (places[i] !== -1) last = places[i];
    else if (only[i]) after.set(last, [...(after.get(last) ?? []), word]);
  });
  const out: string[] = [];
  const put = (word: string) => {
    if (out.length > 0 && !/\s$/.test(out[out.length - 1])) out.push(" ");
    out.push(word);
  };
  for (let at = -1; at < into.length; at += 1) {
    if (at >= 0) put(into[at]);
    for (const word of after.get(at) ?? []) put(word);
  }
  return (/^\s*/.exec(text)?.[0] ?? "") + out.join("");
}

/** Whether `record` is of the note `draft` was typed in. A draft from before the note was shared can't say. */
function sameNote(draft: Draft, record: RecordWords): boolean {
  const documentId = documentIdOf(draft.baseEtag);
  return documentId === null || record.documentId === null || documentId === record.documentId;
}

const textsHeld = (draft: Draft, record: RecordWords, took: string | undefined): string[] =>
  [record.text, draft.took, record.took, took].filter((one): one is string => one !== undefined);

/**
 * What becomes of the draft once the note's record is on the device: `clear`
 * it when the record holds all its words, or keep it, with the text the note
 * joined live sync with while that is still known.
 */
export function handOver(draft: Draft, record: RecordWords | null, took?: string): "clear" | Draft {
  if (record === null || !sameNote(draft, record)) return draft;
  if (withOnlyCopies(record.text, draft.text, textsHeld(draft, record, took), (draft.took ?? record.took ?? took) === undefined) === null) return "clear";
  const joined = record.took ?? took;
  return draft.took !== undefined || joined === undefined ? draft : { ...draft, took: joined };
}

/**
 * What the draft is good for when its note opens on `note`: `clear` it when
 * its words are all held elsewhere, let it `wait` while the record still has
 * words to send (those go first), or offer it, with everything typed on this
 * device in it.
 */
export function draftOnOpen(draft: Draft, record: RecordWords | null, note: { text: string; etag: string }): "clear" | "wait" | Draft {
  const documentId = documentIdOf(note.etag);
  if (record === null || !sameNote(draft, record) || (documentId !== null && record.documentId !== null && documentId !== record.documentId)) return draft;
  // Typed on the very version the record is settled at, so after it: the newest there is.
  if (!record.unsent && draft.baseEtag === note.etag && draft.baseEtag === record.etag) return draft;
  const all = withOnlyCopies(record.text, draft.text, [...textsHeld(draft, record, undefined), note.text], (draft.took ?? record.took) === undefined);
  if (all === null) return "clear";
  if (record.unsent) return "wait";
  // Never on the version now stored: as plain typing on that, live sync would draw the record over it. It is a choice to make.
  return { ...draft, text: all, baseEtag: record.etag === null || record.etag === note.etag ? draft.baseEtag : record.etag };
}

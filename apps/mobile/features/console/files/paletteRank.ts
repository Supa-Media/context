/**
 * The ranking behind `palette.ts`: what a query finds among the palette's items,
 * and in which order.
 *
 * It runs on every letter typed, over every note and folder the console has
 * loaded, which since the whole tree is read at once is the whole workspace:
 * 30,000 names in one real one, where scoring each in full held the browser
 * for most of a second a letter. So `rank` does the full work only for the
 * rows it will draw. Everything else it can tell from a name's band, or from
 * the most its letters could score, and the order is the one scoring every
 * name in full would give (`__tests__/paletteRankSpeed.test.ts` holds both).
 */

import { nameBand, nameQuery, type NameQuery } from "./noteChoices";
import type { PaletteItem } from "./palette";
import { fuzzyMatch, lettersOf, letterScore, mostLetters, prepareText, type PreparedText } from "./paletteLetters";

export { fuzzyMatch };

export interface Match {
  item: PaletteItem;
  score: number;
  /**
   * Half-open `[start, end)` slices of `label` that matched, so the UI can
   * bold them: `label.slice(start, end)`. Ascending, non-overlapping, and
   * adjacent characters merged into one run.
   */
  ranges: readonly [number, number][];
}

/** How many rows the palette will ever hand its list. */
export const DEFAULT_LIMIT = 50;

/**
 * Best first, and the same order every time.
 *
 * Determinism is not tidiness here: a list that reorders between keystrokes
 * while a finger is on its way down is unusable, and on a phone the row under
 * the finger is the whole interaction. Score, then shorter label, then
 * alphabetical, then id — a total order, so the result never depends on the
 * sort being stable or on which folder happened to load first.
 */
function compareMatches(left: Match, right: Match): number {
  if (left.score !== right.score) return right.score - left.score;
  if (left.item.label.length !== right.item.label.length) {
    return left.item.label.length - right.item.label.length;
  }
  if (left.item.label !== right.item.label) return left.item.label < right.item.label ? -1 : 1;
  if (left.item.id === right.item.id) return 0;
  return left.item.id < right.item.id ? -1 : 1;
}

/** How many name bands `nameBand` has (0 to 4). */
const BANDS = 5;

/**
 * What one band is worth: more than any score letters in order can reach, so
 * "llc formation" puts `llc-formation` above a note whose letters merely
 * appear in that order, and typing words in any order still finds the name.
 */
const BAND_WEIGHT = 100_000;

/**
 * A name match strong enough to lead the list over the search's answer: the
 * name starts with, holds, or has a word starting with each word typed
 * (`nameBand` 0 to 2). "Deut 23" for `Deuteronomy 23` is one.
 */
export const STRONG_NAME_SCORE = (BANDS - 2) * BAND_WEIGHT;

/**
 * The words of `label` that a typed word starts, for a name found by its words
 * rather than its letters in order: `llc formation` lights `llc` and
 * `formation` in `llc-formation`.
 */
function wordStartRanges(asked: NameQuery, label: string): [number, number][] {
  const lower = label.toLowerCase();
  if (lower.length !== label.length) return [];
  const ranges: [number, number][] = [];
  for (const word of asked.typed) {
    for (let index = 0; index < lower.length; index += 1) {
      const starts = index === 0 || !/[a-z0-9]/.test(lower[index - 1]);
      if (starts && lower.startsWith(word, index)) {
        ranges.push([index, index + word.length]);
        break;
      }
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges.filter((range, index) => index === 0 || range[0] >= ranges[index - 1][1]);
}

/* -------------------------------------------------------------------------- */
/*                           the same, over many names                        */
/* -------------------------------------------------------------------------- */

/**
 * The folded names of the items a palette was handed, kept by that palette
 * while it is open so each letter does not fold every name again. Weak, and
 * keyed by the item: a note that left the list cannot be found through it.
 */
export type PreparedNames = WeakMap<PaletteItem, readonly PreparedText[]>;

/** The item's label, then its path when it is a note, then its file name when the label is a title. */
function prepare(item: PaletteItem, names: PreparedNames): readonly PreparedText[] {
  const had = names.get(item);
  if (had !== undefined) return had;
  const texts = [prepareText(item.label)];
  if (item.kind === "note") texts.push(prepareText(item.id));
  if (item.name !== undefined) texts.push(prepareText(item.name));
  names.set(item, texts);
  return texts;
}

const isDigitCode = (code: number) => code >= 48 && code <= 57;
/** `noteChoices.ts`'s separators, by character code. */
const SEPARATOR_CODES = new Set([..." \t-_.,;:!?'\"()[]{}/\\|+&#@*~`^=<>%$"].map((char) => char.charCodeAt(0)));

/** Whether a word, as `noteChoices` splits them, starts at `index`; the character there is part of one. */
function startsWordAt(text: string, index: number, from: number): boolean {
  if (index === from) return true;
  const before = text.charCodeAt(index - 1);
  return SEPARATOR_CODES.has(before) || isDigitCode(before) !== isDigitCode(text.charCodeAt(index));
}

/** Where a word of `text`, read from `from`, starts with `typed`; `-1` when none does. */
function wordStart(text: string, typed: string, from: number, end: number): number {
  for (let at = text.indexOf(typed, from); at >= 0 && at + typed.length <= end; at = text.indexOf(typed, at + 1)) {
    if (startsWordAt(text, at, from)) return at;
  }
  return -1;
}

const everyWordStarts = (typed: readonly string[], text: string, from: number, end: number) =>
  typed.length > 0 && typed.every((word) => wordStart(text, word, from, end) >= 0);

/** `nameBand` for a plain ASCII path, without making a word list of every name for every letter. */
function bandOfPlain(asked: NameQuery, { lower, lastSlash, nameEnd: end }: PreparedText): number {
  const { needle, typed, compact } = asked;
  const from = lastSlash + 1;
  const holds = (start: number) => {
    const at = lower.indexOf(needle, start);
    return at >= 0 && at + needle.length <= end;
  };
  if (needle === "" || (lower.startsWith(needle, from) && from + needle.length <= end)) return 0;
  if (holds(from)) return 1;
  if (everyWordStarts(typed, lower, from, end)) return 2;
  if (holds(0) || everyWordStarts(typed, lower, 0, end)) return 3;
  if (compact.length < 3) return -1;
  // The first word with the right first letter: a later one leaves fewer letters to find the rest in.
  let at = wordStart(lower, compact[0], from, end);
  if (at < 0) return -1;
  for (let index = 1; index < compact.length; index += 1) {
    at = lower.indexOf(compact[index], at + 1);
    if (at < 0 || at >= end) return -1;
  }
  return 4;
}

const closer = (left: number, right: number) => (left < 0 ? right : right < 0 ? left : Math.min(left, right));

/** The closest band of an item's name, title or path; `-1` when none matches. */
function bandOf(asked: NameQuery, item: PaletteItem, texts: readonly PreparedText[]): number {
  let best = -1;
  for (const text of item.kind === "note" ? [texts[1], texts[0]] : [texts[0]]) {
    if (best === 0) break;
    best = closer(best, text.plain ? bandOfPlain(asked, text) : nameBand(asked, text.text));
  }
  return best;
}

/**
 * Rank `items` against `query`, best first, capped at `limit`.
 *
 * An empty query returns the items **in their input order**, unfiltered and
 * unsorted — that is what an opened-but-untyped palette shows, and sorting it
 * would mean the list jumps the moment the first character arrives from a
 * different arrangement than it started in.
 *
 * The cap is applied to the ranked order, never to the candidates: `limit` is
 * how many rows the list draws, not how many names are worth considering. A
 * name is passed over early only when the best score its letters could reach
 * is below a full list already found.
 */
export function rank(
  query: string,
  items: readonly PaletteItem[],
  limit: number = DEFAULT_LIMIT,
  names: PreparedNames = new WeakMap(),
): Match[] {
  const trimmed = query.trim();
  const cap = Math.max(0, limit);

  if (trimmed === "") {
    return items.slice(0, cap).map((item) => ({ item, score: 0, ranges: [] }));
  }
  if (cap === 0) return [];

  const asked = nameQuery(trimmed);
  const letters = lettersOf(trimmed);
  const most = mostLetters(trimmed);

  let found: Match[] = [];
  /** The lowest score that can still be drawn, once a full list has been found. */
  let floor = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const texts = prepare(item, names);
    const band = bandOf(asked, item, texts);
    // The band decides first (`noteChoices.ts`): a name every typed word starts
    // beats letters picked out in order, whatever the letters' score. Inside a
    // band the letters' own score orders, as it always has.
    const banded = band < 0 ? 0 : (BANDS - band) * BAND_WEIGHT;
    if (banded + most < floor) continue;
    const hit = letterScore(letters, texts[0]);
    // The name is a second way in, and lights nothing in a title it is not.
    const byName = item.name === undefined ? -1 : letterScore(letters, texts[texts.length - 1]);
    if (band < 0 && hit < 0 && byName < 0) continue;
    const score = banded + Math.max(hit, byName, 0);
    if (score < floor) continue;
    found.push({ item, score, ranges: [] });
    if (found.length >= cap * 2 + 200) {
      found = found.sort(compareMatches).slice(0, cap);
      floor = found[cap - 1].score;
    }
  }
  return found
    .sort(compareMatches)
    .slice(0, cap)
    .map((match) => ({ ...match, ranges: litRanges(trimmed, asked, match.item) }));
}

/** What a drawn row lights: the letters that matched its label, or the words typed when its name matched better. */
function litRanges(query: string, asked: NameQuery, item: PaletteItem): readonly [number, number][] {
  const hit = fuzzyMatch(query, item.label);
  const byName = item.name === undefined ? null : fuzzyMatch(query, item.name);
  return hit !== null && (byName === null || hit.score >= byName.score) ? hit.ranges : wordStartRanges(asked, item.label);
}

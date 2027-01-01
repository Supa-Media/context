/**
 * How well typed letters fit one name, in order: the scoring under
 * `paletteRank.ts`.
 *
 * `fuzzyMatch` says how well and where, for a row that is drawn. `letterScore`
 * says only how well, for the thousands that are not, and gives the same number.
 */

import { baseName as bareName } from "./noteChoices";
import { baseName } from "./paths";

/* -------------------------------------------------------------------------- */
/*                                  scoring                                   */
/* -------------------------------------------------------------------------- */

/** Every matched character is worth something, so a longer match wins. */
const MATCH_BONUS = 16;

/**
 * A match at the start of a word.
 *
 * This is the one that makes this codebase's notes searchable at all: they are
 * all kebab-case (`together-financial-management.md`, `working-with-seyi.md`),
 * so the letters a person actually reaches for are the segment initials. `tfm`
 * has to find the first of those, and it only does if starting a segment is
 * worth more than landing mid-word.
 */
const BOUNDARY_BONUS = 16;

/**
 * Characters matched back-to-back.
 *
 * Worth strictly more than a boundary, because otherwise `proj` prefers
 * `p-r-o-j.md` — four boundary hits — over `projects.md`, which is the exact
 * inversion of what someone typing `proj` means.
 */
const CONSECUTIVE_BONUS = 24;

/**
 * A character matched in the last path segment.
 *
 * A query is nearly always aimed at the note, not the folder it sits in. Per
 * character rather than a flat bonus, so a long match in the basename still
 * beats a long match in the folder part.
 */
const BASENAME_BONUS = 8;

/** Opening a gap costs; widening it costs a little more, up to a point. */
const GAP_OPEN_PENALTY = 6;
const GAP_WIDTH_CAP = 8;

/**
 * Typing the whole name, or the start of it.
 *
 * Measured against the basename as well as the whole label, so a folder that
 * merely *starts* with the query does not outrank the note the query names.
 */
const PREFIX_BONUS = 80;
const EXACT_BONUS = 160;

/** Start of the string, or just after one of these. */
const WORD_BREAKS = new Set(["-", "_", "/", ".", " "]);

const NEG = Number.NEGATIVE_INFINITY;

/**
 * Case-folded, one entry per UTF-16 index.
 *
 * Per character rather than `text.toLowerCase()` because a whole-string
 * lowercase can change length (`"İ"` folds to two characters), and `ranges`
 * are indices into the caller's original string. A character that folds to two
 * simply fails to match, which is a miss rather than a wrong highlight.
 */
function foldCase(text: string): string[] {
  const folded = new Array<string>(text.length);
  for (let index = 0; index < text.length; index += 1) {
    folded[index] = text.charAt(index).toLowerCase();
  }
  return folded;
}

function isBoundary(folded: readonly string[], index: number): boolean {
  return index === 0 || WORD_BREAKS.has(folded[index - 1]);
}

function characterScore(
  folded: readonly string[],
  index: number,
  consecutive: boolean,
  lastSlash: number,
): number {
  let score = MATCH_BONUS;
  if (isBoundary(folded, index)) score += BOUNDARY_BONUS;
  if (consecutive) score += CONSECUTIVE_BONUS;
  if (index > lastSlash) score += BASENAME_BONUS;
  return score;
}

function gapPenalty(skipped: number): number {
  if (skipped <= 0) return 0;
  return -(GAP_OPEN_PENALTY + Math.min(skipped - 1, GAP_WIDTH_CAP));
}

/** Typed the whole thing, or the start of it — on the label or its basename. */
function anchorBonus(query: string, text: string): number {
  const needle = query.toLowerCase();
  const whole = text.toLowerCase();
  const base = baseName(text).toLowerCase();
  if (whole === needle || base === needle) return EXACT_BONUS;
  if (whole.startsWith(needle) || base.startsWith(needle)) return PREFIX_BONUS;
  return 0;
}

function mergeRanges(indices: readonly number[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const index of indices) {
    const last = ranges[ranges.length - 1];
    if (last !== undefined && last[1] === index) last[1] = index + 1;
    else ranges.push([index, index + 1]);
  }
  return ranges;
}

/**
 * Subsequence fuzzy match, case-insensitive. `null` when it does not match.
 *
 * `tgf` matches `together-financial.md`; `gft` does not, because a subsequence
 * is in order. Where a query could match in more than one place — `proj` in
 * `1-projects/proj-notes.md` — this finds the **best-scoring** placement
 * rather than the leftmost one, which is the difference between highlighting
 * the folder and highlighting the note. That is a small dynamic program over
 * (query character, label index); labels are paths, so it is tiny.
 */
export function fuzzyMatch(
  query: string,
  text: string,
): { score: number; ranges: readonly [number, number][] } | null {
  const needle = foldCase(query);
  const haystack = foldCase(text);
  const queryLength = needle.length;
  const textLength = haystack.length;

  // An empty query is a subsequence of everything, and highlights nothing.
  if (queryLength === 0) return { score: 0, ranges: [] };
  if (queryLength > textLength) return null;

  const lastSlash = text.lastIndexOf("/");

  // best[i][j]: the best score for matching query[0..i] with query[i] landing
  // on text[j]. from[i][j]: where query[i - 1] landed in that best run.
  const best: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < queryLength; i += 1) {
    best.push(new Array<number>(textLength).fill(NEG));
    from.push(new Array<number>(textLength).fill(-1));
  }

  for (let j = 0; j <= textLength - queryLength; j += 1) {
    if (haystack[j] === needle[0]) {
      best[0][j] = characterScore(haystack, j, false, lastSlash);
    }
  }

  for (let i = 1; i < queryLength; i += 1) {
    for (let j = i; j < textLength; j += 1) {
      if (haystack[j] !== needle[i]) continue;
      let bestHere = NEG;
      let bestFrom = -1;
      for (let previous = i - 1; previous < j; previous += 1) {
        const carried = best[i - 1][previous];
        if (carried === NEG) continue;
        const total =
          carried +
          gapPenalty(j - previous - 1) +
          characterScore(haystack, j, previous === j - 1, lastSlash);
        if (total > bestHere) {
          bestHere = total;
          bestFrom = previous;
        }
      }
      best[i][j] = bestHere;
      from[i][j] = bestFrom;
    }
  }

  let endIndex = -1;
  let endScore = NEG;
  for (let j = queryLength - 1; j < textLength; j += 1) {
    if (best[queryLength - 1][j] > endScore) {
      endScore = best[queryLength - 1][j];
      endIndex = j;
    }
  }
  if (endIndex < 0) return null;

  const indices: number[] = [];
  let i = queryLength - 1;
  let j = endIndex;
  while (i >= 0 && j >= 0) {
    indices.push(j);
    j = from[i][j];
    i -= 1;
  }
  indices.reverse();

  return { score: endScore + anchorBonus(query, text), ranges: mergeRanges(indices) };
}

/** One text, folded once for `letterScore` and for the bands. */
export interface PreparedText {
  text: string;
  /** `foldCase`, as one string: one place for each of the text's own. */
  folded: string;
  lower: string;
  lastSlash: number;
  /** Where the name ends, its extension left out as `noteChoices` leaves it out. */
  nameEnd: number;
  /** Plain ASCII, where `noteChoices` folds to `lower` and `bandOfPlain` may answer. */
  plain: boolean;
}

// eslint-disable-next-line no-control-regex -- the ASCII range, deliberately.
const NON_ASCII = /[^\x00-\x7f]/;

/** A character that folds to two (`İ`) stands as one that only its own kind matches, as in `fuzzyMatch`. */
const oneEach = (folded: readonly string[]) => folded.map((char) => (char.length === 1 ? char : "\u0000"));

export function prepareText(text: string): PreparedText {
  const lower = text.toLowerCase();
  const plain = !NON_ASCII.test(text);
  const lastSlash = text.lastIndexOf("/");
  return {
    text,
    folded: plain ? lower : oneEach(foldCase(text)).join(""),
    lower,
    lastSlash,
    nameEnd: lastSlash + 1 + bareName(text).length,
    plain,
  };
}

export interface Letters {
  folded: readonly string[];
  lower: string;
}

export function lettersOf(query: string): Letters {
  return { folded: oneEach(foldCase(query)), lower: query.toLowerCase() };
}

/** The most any name's letters can score for `query`. */
export function mostLetters(query: string): number {
  return query.length * (MATCH_BONUS + BOUNDARY_BONUS + CONSECUTIVE_BONUS + BASENAME_BONUS) + EXACT_BONUS;
}

/** `fuzzyMatch(query, text).score`, or `-1` when it does not match: the score without the letters' places. */
export function letterScore(query: Letters, { folded: text, lower, lastSlash }: PreparedText): number {
  const { folded: needle } = query;
  // Most names end here: some letter is missing, or out of order.
  for (let index = 0, at = -1; index < needle.length; index += 1) {
    at = text.indexOf(needle[index], at + 1);
    if (at < 0) return -1;
  }
  const alone = (at: number) =>
    MATCH_BONUS + (at === 0 || WORD_BREAKS.has(text[at - 1]) ? BOUNDARY_BONUS : 0) + (at > lastSlash ? BASENAME_BONUS : 0);

  // `fuzzyMatch`'s table, kept only at the places each letter appears.
  let places: number[] = [];
  let scores: number[] = [];
  for (let at = text.indexOf(needle[0]); at >= 0; at = text.indexOf(needle[0], at + 1)) {
    places.push(at);
    scores.push(alone(at));
  }
  for (let index = 1; index < needle.length; index += 1) {
    const nextPlaces: number[] = [];
    const nextScores: number[] = [];
    for (let at = text.indexOf(needle[index], places[0] + 1); at >= 0; at = text.indexOf(needle[index], at + 1)) {
      let best = NEG;
      for (let k = 0; k < places.length && places[k] < at; k += 1) {
        const skipped = at - places[k] - 1;
        const total = scores[k] + (skipped === 0 ? CONSECUTIVE_BONUS : gapPenalty(skipped));
        if (total > best) best = total;
      }
      nextPlaces.push(at);
      nextScores.push(best + alone(at));
    }
    places = nextPlaces;
    scores = nextScores;
  }

  let best = NEG;
  for (const score of scores) if (score > best) best = score;
  const base = lower.lastIndexOf("/") + 1;
  const typed = query.lower;
  if (lower === typed || (lower.length - base === typed.length && lower.startsWith(typed, base))) return best + EXACT_BONUS;
  return lower.startsWith(typed) || lower.startsWith(typed, base) ? best + PREFIX_BONUS : best;
}

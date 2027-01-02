/** How a search over this device's notes folds, ranks and quotes them. See `mirrorSearch.ts` for what it searches. */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";

/**
 * How much of one note is searched and held in memory.
 *
 * A mailbox note can be megabytes; holding a few of those twice over would be
 * most of what this costs. Two hundred thousand characters is a very long
 * document and a small fraction of a large mailbox, and the gateway's own
 * index sheds oversized notes too — see "A shed index must say so" in
 * `docs/decisions/search.md`. A term only past the bound is a miss.
 */
export const MAX_SEARCHED_CHARS = 200_000;

/** The server's snippet width (`snippetLinesFor` in `apps/mcp/src/search/visible.js`). */
const SNIPPET_CHARS = 200;
const SNIPPET_LINES = 3;
/** How much of a long line to keep before the hit when cutting a window around it. */
const SNIPPET_LEAD = 60;

export interface DeviceSearchHit {
  path: string;
  title: string;
  snippets: string[];
}

/* ---------------------------------- folding ------------------------------- */

/* eslint-disable no-control-regex -- the ASCII range, deliberately. */
const NON_ASCII = /[^\x00-\x7f]/;
/** Without the `u` flag on purpose: each UTF-16 code unit, so a length is kept unit for unit. */
const NON_ASCII_UNITS = /[^\x00-\x7f]/g;
/* eslint-enable no-control-regex */

/**
 * Folded characters, memoised. Holds single characters and never text — the
 * set is bounded by the alphabets somebody writes in.
 */
const foldedChars = new Map<string, string>();

/** One character, lowercased and without its accent, as exactly one code unit. */
export function foldChar(ch: string): string {
  const known = foldedChars.get(ch);
  if (known !== undefined) return known;
  let out = ch;
  try {
    const lower = ch.toLowerCase();
    // NFD splits "é" into "e" and a combining mark; the base is what matters.
    // A character whose lowercase is longer ("İ" → "i̇") keeps its first unit,
    // so the folded text stays the same length as the original.
    const base = lower.normalize("NFD")[0];
    if (base !== undefined) out = base;
  } catch {
    // An engine without `normalize` folds case only, which is still correct
    // for every unaccented query.
    out = ch.toLowerCase()[0] ?? ch;
  }
  foldedChars.set(ch, out);
  return out;
}

/**
 * Text lowercased and stripped of accents, **at the same length**.
 *
 * The length is the point: a hit found at offset `i` in the folded text is the
 * same character at offset `i` in the original, so a snippet is cut from the
 * words somebody actually wrote rather than from their folded form. ASCII —
 * nearly all of most notes — takes the engine's own `toLowerCase`, which
 * preserves length for it; only the other characters go one by one.
 */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  if (!NON_ASCII.test(lower)) return lower;
  if (lower.length === text.length) return lower.replace(NON_ASCII_UNITS, foldChar);
  // Some character lowercased to more than one unit. Fold unit by unit
  // instead: ASCII runs lowercase at their length, and `foldChar` answers one
  // unit for every other.
  return text.replace(NON_ASCII_UNITS, foldChar).replace(/[A-Z]+/g, (run) => run.toLowerCase());
}

/**
 * The words of a query, folded, in order, once each.
 *
 * Split on anything that is not a letter or a digit — which also drops the
 * combining marks of a query typed in decomposed form. One-letter words are
 * dropped unless they are all there is: "a review" means "review".
 */
export function queryTerms(query: string): string[] {
  const words = fold(query.normalize("NFC")).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const long = words.filter((word) => word.length >= 2);
  return [...new Set(long.length > 0 ? long : words)];
}

/** A note's file name, for one with no heading. */
export const fileTitle = (path: string) => (withoutTextExtension(path.split("/").pop() ?? path) as string);

/** A note's own `#` heading, or its filename — `noteTitle` in the gateway. */
function titleOf(path: string, text: string): { title: string; line: number } {
  const lines = text.split("\n", 400);
  const at = lines.findIndex((line) => /^#{1,6}\s+\S/.test(line));
  if (at !== -1) {
    return { title: lines[at]!.replace(/^#{1,6}\s+/, "").trim().slice(0, 200), line: at };
  }
  return { title: fileTitle(path), line: -1 };
}

export interface Doc {
  path: string;
  etag: string;
  title: string;
  /** The line the title came from, left out of snippets — it is already the row's label. */
  titleLine: number;
  foldedTitle: string;
  foldedPath: string;
  text: string;
  folded: string;
}

export function docOf(path: string, etag: string, body: string): Doc {
  const text = body.length > MAX_SEARCHED_CHARS ? body.slice(0, MAX_SEARCHED_CHARS) : body;
  const { title, line } = titleOf(path, text);
  return {
    path,
    etag,
    title,
    titleLine: line,
    foldedTitle: fold(title),
    foldedPath: fold(path),
    text,
    folded: fold(text),
  };
}

/* ---------------------------------- ranking ------------------------------- */

const WORD_START = /[^\p{L}\p{N}]/u;

function startsWord(haystack: string, at: number): boolean {
  return at === 0 || WORD_START.test(haystack[at - 1]!);
}

/** How well the title and path carry the terms, or `null` when some term is not in either. */
export function nameScore(doc: Pick<Doc, "foldedTitle" | "foldedPath">, terms: readonly string[], whole: string): number | null {
  let score = doc.foldedTitle === whole ? 20 : 0;
  for (const term of terms) {
    const inTitle = doc.foldedTitle.indexOf(term);
    if (inTitle === 0) score += 4;
    else if (inTitle > 0) score += startsWord(doc.foldedTitle, inTitle) ? 3 : 2;
    else if (doc.foldedPath.includes(term)) score += 1;
    else return null;
  }
  return score;
}

/** Occurrences of `term` in `text`, stopping at `cap`. */
function occurrences(text: string, term: string, cap: number): number {
  let count = 0;
  for (let at = text.indexOf(term); at !== -1 && count < cap; at = text.indexOf(term, at + term.length)) {
    count += 1;
  }
  return count;
}

interface Ranked {
  doc: Doc;
  /** 0 — every term in the title or path; 1 — the body was needed. */
  tier: 0 | 1;
  score: number;
  first: number;
}

function rankDoc(doc: Doc, terms: readonly string[], whole: string): Ranked | null {
  const byName = nameScore(doc, terms, whole);
  if (byName !== null) return { doc, tier: 0, score: byName, first: 0 };
  let score = 0;
  let first = Number.MAX_SAFE_INTEGER;
  for (const term of terms) {
    const inName = doc.foldedTitle.includes(term) || doc.foldedPath.includes(term);
    const at = doc.folded.indexOf(term);
    if (at === -1 && !inName) return null;
    if (at !== -1) {
      first = Math.min(first, at);
      score += occurrences(doc.folded, term, 10);
    }
    if (inName) score += 3;
  }
  return { doc, tier: 1, score, first };
}

function compare(a: Ranked, b: Ranked): number {
  return (
    a.tier - b.tier ||
    b.score - a.score ||
    a.first - b.first ||
    a.doc.path.length - b.doc.path.length ||
    (a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : 0)
  );
}

/* ---------------------------------- snippets ------------------------------ */

/**
 * Up to three lines that carry a term, as the gateway's `snippetLinesFor` cuts
 * them — trimmed, at most 200 characters — except that a long line is cut
 * *around* the hit rather than from its start, so a word three hundred
 * characters into a paragraph is on screen rather than past the cut.
 */
function snippetsOf(doc: Doc, terms: readonly string[]): string[] {
  const lines = doc.text.split("\n");
  const folded = doc.folded.split("\n");
  const out: string[] = [];
  for (let n = 0; n < lines.length && out.length < SNIPPET_LINES; n += 1) {
    if (n === doc.titleLine) continue;
    const line = lines[n]!;
    const foldedLine = folded[n] ?? "";
    let hit = -1;
    for (const term of terms) {
      const at = foldedLine.indexOf(term);
      if (at !== -1 && (hit === -1 || at < hit)) hit = at;
    }
    if (hit === -1 || line.trim() === "") continue;
    const trimmed = line.trim();
    if (trimmed.length <= SNIPPET_CHARS) {
      out.push(trimmed);
      continue;
    }
    const start = Math.max(0, hit - SNIPPET_LEAD);
    const window = line.slice(start, start + SNIPPET_CHARS).trim();
    out.push(`${start > 0 ? "…" : ""}${window}${start + SNIPPET_CHARS < line.length ? "…" : ""}`);
  }
  return out;
}


/** The notes among `docs` that carry every term, best first, as the page shows them. */
export function rankDocs(docs: Iterable<Doc>, terms: readonly string[], limit: number): { hits: DeviceSearchHit[]; matchCount: number } {
  const whole = terms.join(" ");
  const ranked: Ranked[] = [];
  for (const doc of docs) {
    const match = rankDoc(doc, terms, whole);
    if (match !== null) ranked.push(match);
  }
  ranked.sort(compare);
  return {
    hits: ranked.slice(0, limit).map(({ doc }) => ({
      path: doc.path,
      title: doc.title,
      snippets: snippetsOf(doc, terms),
    })),
    matchCount: ranked.length,
  };
}

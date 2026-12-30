/**
 * Corpus-independent evidence for a word hit across workspaces
 * (`tools/search.js` `fuseEverywhere`).
 *
 * The word ranks are fused, not scored: a workspace's BM25 depends on its own
 * corpus, so one workspace's first hit is not comparable with another's
 * (`docs/decisions/search/blended-search.md`). Two things are comparable,
 * because they are read from the query and the hit alone, never from any
 * workspace's statistics:
 *
 *   - title coverage: the share of the query's terms that the title or the
 *     file name holds;
 *   - phrase: the whole query, as one run of words, appears in the title, the
 *     file name or a snippet.
 *
 * The fused score adds `TITLE_WEIGHT * coverage + PHRASE_BONUS` (when a phrase)
 * for each word hit that counts, before the path prior multiplies it.
 */

import { SNIPPET_CLOSE, SNIPPET_OPEN } from "./d1/query.js";
import { fileNameOf, folderOf, noteName, ownName } from "./noteName.js";
import { FILLER_WORDS, stem } from "./text.js";
import { DEFAULT_RANKING } from "./ranking.js";

/** A word of one or two letters is not a term: "a", "of", "to". */
const MIN_TERM_LENGTH = 3;

/**
 * What the title or file name holding every query term is worth.
 *
 * The rank ladder is `1 / (60 + rank)`, so a rank-0 word hit is 1/61 ≈ 0.0164,
 * and near the top the ladder is flat (rank 0 to rank 1 is 0.00026). Two
 * constraints fix the weight:
 *   - a hit whose title holds every word beats another workspace's rank-0 hit
 *     with no title match and similar meaning. The weight must exceed
 *     1/61 − 1/(61+r) for the titled hit's own word rank r: about 0.0023 at
 *     r = 10 and 0.0031 at r = 15.
 *   - a title match alone does not beat a note strong on both word rank and
 *     meaning. For a titled hit weak on both (ranks r and m) the weight must be
 *     below 2/61 − 1/(61+r) − 1/(61+m): about 0.0046 when both are 10.
 * 1/305 (a fifth of a rank-0 hit, about the geometric middle of those bounds)
 * meets both. The starting value of 1/61 does not: a hit at word and meaning
 * rank 10 with a title match would score 0.0446, above a rank-0 note on both
 * (0.0328).
 */
export const TITLE_WEIGHT = DEFAULT_RANKING.titleWeight;

/**
 * The whole query as a phrase in the title, the file name or a snippet. Half a
 * rank-0 hit: it adds to the title's coverage, so a note titled with the query
 * (coverage 1 plus the phrase) lifts clear of a rank-0 hit with no title, while
 * the coverage weight alone stays under the strong-on-both note.
 */
export const PHRASE_BONUS = DEFAULT_RANKING.phraseBonus;

/** A snippet with any FTS highlight marks removed. The marks are empty today (`d1/query.js`); the rule stays if they are not. */
export function unmarked(text) {
  let out = String(text ?? "");
  if (SNIPPET_OPEN) out = out.split(SNIPPET_OPEN).join("");
  if (SNIPPET_CLOSE) out = out.split(SNIPPET_CLOSE).join("");
  return out;
}

/** Lowercased runs of letters and digits. Anything else separates words, so "2027-plan" reads as "2027 plan". */
function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * The distinct terms of a query: its words without the one- and two-letter ones and without the words that only say
 * how it is asked (`FILLER_WORDS`), so "why I started Context" is held against a name as "started context".
 */
export function queryTerms(query) {
  return [...new Set(words(query).filter((word) => word.length >= MIN_TERM_LENGTH && !FILLER_WORDS.has(word)))];
}

/** The name a hit goes by (`noteName.js`). A key may carry `@name/` in front, which is a workspace, not a folder. */
export const fileStem = (key) => noteName(String(key ?? ""));

/**
 * The name a hit is weighed by for `query`: its folder's name and its file's, or its file's alone where only the folder
 * says any of it. Every note in `book-club/` holds "book club", so the folder counts for the note that stands for it
 * (`about.md`), or beside a word that is the note's own ("company creed" is `company/creed.md`), and never by itself.
 */
function nameFor(query, hit) {
  const path = String(hit.key ?? "");
  if (ownName(path) !== fileNameOf(path)) return noteName(path);
  const own = new Set(words(`${hit.title ?? ""} ${fileNameOf(path)}`).map(stem));
  const folder = new Set(words(folderOf(path)).map(stem));
  return queryTerms(query).some((term) => own.has(stem(term)) && !folder.has(stem(term))) ? noteName(path) : fileNameOf(path);
}

/**
 * The share of the query's terms that the hit's title or name (`nameFor`) holds, from
 * 0 to 1, a word and its other forms counting as one (`stem`: "position" is held
 * by "Positioning", "started" by `why-context-started`). A query with no term
 * (only short or filler words) has no coverage.
 *
 * @param {string} query
 * @param {{key: string, title?: string}} hit
 * @returns {number}
 */
export function titleCoverage(query, hit) {
  const terms = queryTerms(query);
  if (terms.length === 0) return 0;
  const held = new Set(words(`${hit.title ?? ""} ${nameFor(query, hit)}`).map(stem));
  return terms.filter((term) => held.has(stem(term))).length / terms.length;
}

/**
 * Whether the whole query, its words in order and adjacent, appears in the
 * title, the file name or a snippet. Case, whitespace and punctuation do not
 * count, so a hyphenated file name matches the query's words.
 *
 * @param {string} query
 * @param {{key: string, title?: string, snippets?: string[]}} hit
 * @returns {boolean}
 */
export function hasPhrase(query, hit) {
  return phraseIn(query, hit) !== null;
}

/**
 * Where the whole query appears as a phrase: "name" (the title or the file name), "snippet" (only in the text), or
 * null. A note that quotes the question in its text (a saved chat, a hand-off) holds the phrase there and nowhere
 * else, so the two are weighed apart (`phraseBonus`, `snippetPhraseBonus`).
 */
export function phraseIn(query, hit) {
  const phrase = words(query).join(" ");
  if (!phrase) return null;
  const holds = (text) => ` ${words(text).join(" ")} `.includes(` ${phrase} `);
  if ([hit.title, nameFor(query, hit)].some(holds)) return "name";
  if ((hit.snippets ?? []).map(unmarked).some(holds)) return "snippet";
  return null;
}

/**
 * The corpus-free bonus for a word hit: `TITLE_WEIGHT` times its title
 * coverage, plus `PHRASE_BONUS` when the query is a phrase in it. Zero with no
 * query, so a caller that passes none is unchanged.
 *
 * @param {string | undefined} query the person's words, as typed
 * @param {{key: string, title?: string, snippets?: string[]}} hit
 * @returns {number}
 */
export function evidenceBonus(query, hit, ranking = DEFAULT_RANKING) {
  if (typeof query !== "string" || !query.trim()) return 0;
  const where = phraseIn(query, hit);
  const phrase = where === "name" ? ranking.phraseBonus : where === "snippet" ? (ranking.snippetPhraseBonus ?? ranking.phraseBonus) : 0;
  return ranking.titleWeight * titleCoverage(query, hit) + phrase;
}


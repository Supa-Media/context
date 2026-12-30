/**
 * "Rerank" (`rerank` in search's config, `config/searchConfig.json`; the last Rank step, on the finished list): a
 * second, slower look at the best notes a search found. Every step before it ranks by words shared and by closeness,
 * so a note that says the question's words often can sit above the note the question is about. A cross-encoder reads
 * the query beside each note's path, title, opening and matched snippet and says how likely it is to answer; the note then
 * climbs `rerankWeight` places for each unit its log-odds are higher (`byAnswer`).
 *
 * It reads the finished list, once, rather than each workspace's rows: one model call however many workspaces answered,
 * for the notes shown and those that just missed the list (`SPARE_NOTES`, `config/nodes.js`). It reads the path and
 * the opening because the title and snippet alone made the order worse (docs/decisions/search/reread.md).
 *
 * It reads only notes the search already found and the person may see, so privacy is the search's. When the
 * model fails, is slow or answers out of shape, the list stands as it was.
 */

import { unmarked } from "./evidence.js";
import { objectMeaningSnippets } from "./meaning/objectMeaning.js";
import { snippetFromText } from "./meaning/snippet.js";
import { fileNameOf } from "./noteName.js";

/** The Workers AI cross-encoder (`@cf/baai/bge-reranker-base`): { query, contexts: [{ text }] } → { response: [{ id, score }] }. */
export const RERANK_MODEL = "@cf/baai/bge-reranker-base";

/** A note's path as words: `projects/instant-pages/about.md` is "projects / instant pages / about". */
const pathWords = (path) => [...path.split("/").slice(0, -1), fileNameOf(path)].join(" / ").replace(/-/g, " ");

/** What the reranker reads of one note, plain: its path in its workspace, its title, its opening and its snippets. */
export function rerankText({ path, opening = "", title = "", snippets = [] }, chars) {
  return [pathWords(path), title, opening, ...(Array.isArray(snippets) ? snippets : []).map(unmarked)]
    .filter((text) => typeof text === "string" && text.trim())
    .join("\n")
    .slice(0, chars);
}

/**
 * The first `chars` characters of each note in one workspace, by path (passage 0, as `meaning/snippet.js` cuts it). One
 * call to the workspace's object for all of them; a store not on its object reads each note. A note that could not be
 * read has no opening and is read by its path and snippet. The paths are ones the search already found for the person.
 */
export async function readOpenings(store, paths, chars) {
  if (paths.length === 0 || !(chars > 0)) return new Map();
  const served = await objectMeaningSnippets(store, paths.map((path) => ({ path, chunk: 0 })), chars);
  const read = served ?? new Map(
    await Promise.all(
      paths.map(async (path) => {
        try {
          const object = await store?.get?.(path);
          return [path, object ? snippetFromText(path, await object.text(), 0, chars) : null];
        } catch {
          return [path, null];
        }
      }),
    ),
  );
  return new Map([...read].map(([path, lead]) => [path, lead?.snippets?.[0] ?? ""]));
}

/**
 * The reranker's scores for `texts`, by index, or null when there is no model or its answer is not one score each.
 *
 * @param {{run: Function} | null} ai the Workers AI binding the search's store carries (`store.ai`)
 */
export async function rerankScores(ai, query, texts) {
  if (!ai || typeof ai.run !== "function" || texts.length === 0) return null;
  const answer = await ai.run(RERANK_MODEL, { query, contexts: texts.map((text) => ({ text })) });
  const rows = Array.isArray(answer?.response) ? answer.response : null;
  if (!rows) return null;
  const scores = new Array(texts.length).fill(null);
  for (const row of rows) {
    if (Number.isInteger(row?.id) && row.id >= 0 && row.id < texts.length && typeof row.score === "number" && Number.isFinite(row.score)) scores[row.id] = row.score;
  }
  return scores.every((score) => score !== null) ? scores : null;
}

/** Scores already read in this isolate, by query and text: the reranker answers the same for the same pair. */
const KNOWN = new Map();
// About forty searches' worth: each entry keeps the up to 900 characters it scored, in memory every request shares.
const KNOWN_MOST = 1200;
const pairKey = (query, text) => `${query}\u0000${text}`;
function remember(key, score) {
  if (KNOWN.size >= KNOWN_MOST) KNOWN.delete(KNOWN.keys().next().value);
  KNOWN.set(key, score);
}
/** Forget every remembered score (tests). */
export function forgetRerankScores() {
  KNOWN.clear();
}

/**
 * Score `texts` beside `query` in at most one model call: a pair this isolate already scored is not sent again.
 * Answers `{ scores, calls, sent, chars }` (scores by index of `texts`), or `{ skipped }` saying why there are none.
 */
async function scoreTexts(ai, query, texts) {
  // Held here, not read back from `KNOWN` at the end: remembering the new scores can let the oldest ones go.
  const held = new Map(texts.map((text) => [text, KNOWN.get(pairKey(query, text))]));
  const wanted = [...held].filter(([, score]) => score === undefined).map(([text]) => text);
  if (wanted.length > 0) {
    let scores;
    try {
      scores = await rerankScores(ai, query, wanted);
    } catch {
      return { skipped: "the reranker failed" };
    }
    if (!scores) return { skipped: ai ? "the reranker answered out of shape" : "no model here" };
    wanted.forEach((text, i) => {
      held.set(text, scores[i]);
      remember(pairKey(query, text), scores[i]);
    });
  }
  return { scores: texts.map((text) => held.get(text)), calls: wanted.length ? 1 : 0, sent: wanted.length, chars: wanted.reduce((n, t) => n + t.length, 0) };
}

/** A score from 0 to 1 as log-odds, so 0.99 beside 0.9 counts as the difference it is. */
const logOdds = (score) => {
  const p = Math.min(1 - 1e-6, Math.max(1e-6, score));
  return Math.log(p / (1 - p));
};

/**
 * `items` in the order of their place less `weight` places for each unit of log-odds: near-equal scores keep the order
 * the search gave (two near-copies of a note are its call, not the model's), and a note the model is much surer of rises.
 */
export function byAnswer(items, scores, weight) {
  const at = items.map((item, place) => ({ item, place, stands: place - weight * logOdds(scores[place]) }));
  return at.sort((a, b) => a.stands - b.stands || a.place - b.place).map(({ item }) => item);
}

/**
 * The first `rerankTop` of `notes` (`{ hit, path, opening, side }`, in the search's order) read beside the query and
 * put in the model's order, the rest after them as they were. Notes on different `side`s keep the places their sides
 * held: a caller that named a workspace put its notes above or below the others' on purpose (`fuse.js` `boost`).
 *
 * Answers `{ hits, reranked }`: `reranked` is `{ calls, read, sent, chars, ms }`, or `{ skipped }` saying why the list
 * stands as it was.
 */
export async function rerankNotes(ai, query, notes, { rerankTop, rerankWeight, rerankChars }, now = Date.now) {
  const stands = (skipped) => ({ hits: notes.map(({ hit }) => hit), reranked: { skipped } });
  if (typeof query !== "string" || !query.trim()) return stands("no words to read beside");
  const head = notes.slice(0, rerankTop);
  if (head.length < 2) return stands("fewer than two notes");
  const started = now();
  const got = await scoreTexts(ai, query, head.map(({ hit, path, opening }) => rerankText({ path, opening, title: hit.title, snippets: hit.snippets }, rerankChars)));
  if (got.skipped) return stands(got.skipped);
  const out = [...head];
  for (const side of new Set(head.map((note) => note.side))) {
    const places = head.map((_, i) => i).filter((i) => head[i].side === side);
    byAnswer(places, places.map((i) => got.scores[i]), rerankWeight).forEach((from, k) => (out[places[k]] = head[from]));
  }
  return { hits: [...out, ...notes.slice(rerankTop)].map(({ hit }) => hit), reranked: { calls: got.calls, read: head.length, sent: got.sent, chars: got.chars, ms: now() - started } };
}

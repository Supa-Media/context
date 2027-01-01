/**
 * A search answered by the workspace's object (`workspaceStore/searchIndex.js`): one call to the object that holds
 * the notes (decided 2026-11-03, Dev's "every read and write under 0.1 s";
 * `docs/decisions/search/object-word-index.md`).
 *
 * The queries, the ranking and the live `canSee` over every row before it leaves are `answerFromProjection`'s
 * (`d1/serve.js`), and the count is taken after that filter.
 *
 * `null` is "not answered here": the object's notes are not caught up yet (a catch-up pass is then sent behind the
 * response), or the object failed. Where the object holds the notes the caller says search is catching up, and asks
 * nothing else (`visibleNotes.js`); a store with no object is answered by its bucket's own index.
 */

import { canSee } from "../privacy/engine.js";
import { folderPrefix } from "./indexable.js";
import { answerFromProjection } from "./d1/serve.js";
import { phaseTook } from "../mcp/phase.js";
import { queryTerms } from "./sharedWords.js";
import { SEARCH_BUSY_MESSAGE } from "../workspaceStore/searchOutbox.js";
import { searchRouteAllowed } from "../searchSplitFlags.js";

/** Catch-up calls one search sends behind its response: a bounded slice each (`BUILD_ROWS`, `BUILD_BYTES`), one after another. */
export const BUILD_CALLS = 40;

/** Whether this store's searches are answered by its workspace's objects, so that no index is kept in a bucket. */
export const answersFromObject = (store) => Boolean(store?.objectSearch || store?.searchSplit);

/** Catch the object's index up behind a response, a call at a time, until nothing is waiting. Never throws. */
async function buildBehind(object) {
  for (let call = 0; call < BUILD_CALLS; call += 1) {
    let answer;
    try {
      answer = await object.searchBuild();
    } catch {
      return;
    }
    if (answer?.served !== true || !(answer.waiting > 0)) return;
  }
}

class NotServed extends Error {
  constructor(waiting) {
    super("not served");
    this.waiting = waiting;
  }
}

/**
 * @param {object} store the request's store; `store.objectSearch` is the object's client where it may answer
 * @param {{set: (key: string, value: unknown) => void}} trace
 * @returns {Promise<{hits: object[], matchCount: number, matchCountIsFloor: boolean}|null>}
 */
export async function objectSearchAnswer(store, scope, rules, overrides, query, prefix, trace, { apart = null, wordStats: askStats = false, contentWords = true } = {}) {
  if (store?.searchSplit && typeof store.searchSplit.word === "function" && searchRouteAllowed(store)) {
    // Routed to the workspace's SearchStore (SUPA-461 PR 3): it pre-filters, authorizes through WorkspaceStore
    // before the page is cut, and the gateway never falls back to a scan when it is busy.
    // The gateway's own live canSee still filters every routed hit (design.md 2.4), and apart is excluded here.
    const sent = Date.now();
    const terms = askStats ? queryTerms(query) : [];
    let answer;
    try {
      answer = await store.searchSplit.word({
        query,
        prefix: folderPrefix(prefix),
        contentWords,
        ...(typeof apart === "string" && apart !== "" ? { apart } : {}),
        ...(terms.length > 0 ? { stats: terms } : {}),
      });
    } catch {
      trace.set("objectSearch", "search_split_failed");
      return { busy: true, error: SEARCH_BUSY_MESSAGE, hits: [], matchCount: 0, matchCountIsFloor: true };
    }
    if (!answer || answer.served !== true || answer.busy === true) {
      trace.set("objectSearch", "search_split_busy");
      return { busy: true, error: SEARCH_BUSY_MESSAGE, hits: [], matchCount: 0, matchCountIsFloor: true };
    }
    const rawHits = Array.isArray(answer.hits) ? answer.hits : [];
    const hits = rawHits.filter((hit) => typeof hit?.key === "string" && hit.key !== apart && canSee(hit.key, scope, rules, overrides));
    const dropped = rawHits.length - hits.length;
    const rawCount = Number.isFinite(answer.matchCount) ? answer.matchCount : rawHits.length;
    // Every counted row must have passed this gateway's own live canSee too, not only WorkspaceStore's authorize:
    // countKeys carries the authorized paths up to the reporting cap so divergence cannot leave a hidden row in the count.
    const countKeys = Array.isArray(answer.countKeys) ? answer.countKeys.filter((key) => typeof key === "string") : null;
    let matchCount;
    let matchCountIsFloor;
    let droppedFromCount = 0;
    if (countKeys !== null) {
      const visibleKeys = new Set();
      for (const key of countKeys) {
        if (key !== apart && canSee(key, scope, rules, overrides)) visibleKeys.add(key);
      }
      droppedFromCount = countKeys.length - visibleKeys.size;
      matchCount = visibleKeys.size;
      matchCountIsFloor = answer.matchCountIsFloor === true || droppedFromCount > 0 || rawCount > countKeys.length;
    } else {
      // An older SearchStore during a deploy sends no count keys: count only the hits this gateway checked itself.
      matchCount = rawCount <= rawHits.length ? Math.max(0, rawCount - dropped) : hits.length;
      matchCountIsFloor = answer.matchCountIsFloor === true || dropped > 0 || rawCount > rawHits.length;
    }
    trace.set("objectSearch", "search_split");
    trace.set("hits", hits.length);
    trace.set("matches", matchCount);
    trace.set("matchesIsFloor", matchCountIsFloor);
    phaseTook(store, "search_split_word", Date.now() - sent);
    return {
      hits,
      matchCount,
      matchCountIsFloor,
      ...(answer.wordStats && dropped === 0 && droppedFromCount === 0 ? { wordStats: answer.wordStats } : {}),
    };
  }
  const object = store?.objectSearch ?? null;
  if (object === null || typeof object.search !== "function") return null;
  // Asked for (`askStats`), the first call also asks each table it reads how many chunks it has and how many hold each
  // query word (`sharedWords.js`), so a search across workspaces can score every hit on one scale. Summed over the
  // tables the caller's tier reads, the same tables BM25 already scores against.
  const terms = askStats ? queryTerms(query) : [];
  let wordStats = null;
  const client = {
    search: async (sent0) => {
      const tables = wordStats === null && terms.length > 0 ? [...new Set(sent0.map((ask) => ask.table))] : [];
      const asks = [...sent0, ...tables.map((table) => ({ table, stats: terms }))];
      const sent = Date.now();
      // An object still on code that has no stats ask (a deploy in flight) refuses it: the search goes on without the
      // shared scale rather than failing the workspace.
      const answer = tables.length > 0 ? await object.search(asks).catch(() => (tables.length = 0, object.search(sent0))) : await object.search(asks);
      if (answer?.served !== true || !Array.isArray(answer.answers)) throw new NotServed(answer?.waiting ?? null);
      if (tables.length > 0) {
        const counted = answer.answers.slice(sent0.length);
        if (counted.every((c) => c && Number.isFinite(c.n))) {
          wordStats = { n: 0, df: {} };
          for (const c of counted) {
            wordStats.n += c.n;
            for (const term of terms) wordStats.df[term] = (wordStats.df[term] ?? 0) + (Number(c.df?.[term]) || 0);
          }
        }
        answer.answers = answer.answers.slice(0, sent0.length);
      }
      // The call's round trip by whether the object ran the any-word retry (`inside:word_retry_run`) or left it unrun
      // because the strict half found rows (`inside:word_retry_skipped`); a search with no retry to run is neither.
      if (asks.some((ask) => Array.isArray(ask.unlessRows))) phaseTook(store, answer.answers.some((rows) => rows === null) ? "word_retry_skipped" : "word_retry_run", Date.now() - sent);
      return answer.answers;
    },
  };
  try {
    const answer = await answerFromProjection(client, {
      query,
      contentWords,
      prefix: folderPrefix(prefix),
      tier: scope,
      // `apart` only narrows: a path the asker already holds, answered as if absent (`searchVisibleNotes`).
      isVisible: (path) => path !== apart && canSee(path, scope, rules, overrides),
      onCounts: (candidates, visible) => {
        trace.set("fastCandidates", candidates);
        trace.set("fastVisible", visible);
      },
      // A current index's miss is the answer.
      missIsAnswer: true,
      // The any-word retry is left unrun while the strict half finds rows, for a private-scope caller alone. Such a
      // caller may read every row, so the retry is asked again only by a change between the two calls. For a team
      // caller a second call would mean "a note you may not read holds every word you typed", and a second call
      // can be timed; theirs is always run beside the strict half, as before.
      lazyRetry: scope === "private",
      countWords: terms.length > 0,
    });
    trace.set("objectSearch", answer === null ? "unanswered" : "served");
    return answer === null ? null : { ...answer, ...(wordStats ? { wordStats } : {}) };
  } catch (error) {
    if (error instanceof NotServed) {
      trace.set("objectSearch", "catching_up");
      // More notes to index than one search may spend: a pass behind the response, so a later search is served here.
      if (typeof store.defer === "function" && typeof object.searchBuild === "function") store.defer(buildBehind(object));
      if (store?.searchRollback === true) return { busy: true, error: SEARCH_BUSY_MESSAGE, hits: [], matchCount: 0, matchCountIsFloor: true };
      return null;
    }
    trace.set("objectSearch", "failed");
    if (store?.searchRollback === true) return { busy: true, error: SEARCH_BUSY_MESSAGE, hits: [], matchCount: 0, matchCountIsFloor: true };
    return null;
  }
}

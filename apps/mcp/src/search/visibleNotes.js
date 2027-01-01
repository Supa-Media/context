/** `searchVisibleNotes` — a search over the notes a caller can see, within its budget. */

import { folderPrefix, isIndexableNote } from "./indexable.js";
import { BUDGET_EXHAUSTED } from "./budget.js";
import { canSee } from "../privacy/engine.js";
import { createSearchBudget } from "./maintain.js";
import { createSearchTrace, logSearchTrace, reportSearchTiming } from "./trace.js";
import { DEFERRED_SYNC_FLOOR } from "./pacing.js";
import { scanVisibleNotes } from "./scan.js";
import { answersFromObject, objectSearchAnswer } from "./objectSearch.js";
import { wordSearchAsked } from "./wordsFirst.js";
import { maintainIndexAfter } from "./maintenance.js";
import { SEARCH_SUBREQUEST_BUDGET, searchIndexedNotes } from "./visible.js";

/**
 * The one search path, shared by `search_notes` and the ChatGPT-dialect
 * `search`. Splitting it from the formatting is what keeps the two tools
 * incapable of disagreeing about what a query matches — the difference between
 * them is only the shape of the answer.
 *
 * The indexed answer itself is `searchIndexedNotes`, in `search/visible.js`,
 * so that the console can ask the same question of the same bucket without
 * there being a second search. Everything specific to *this* surface stays
 * here: the gateway's privacy engine bound into the two predicates, the
 * subrequest budget the whole invocation shares, and the literal scan that
 * answers when there is no usable index — a fallback a Worker can afford
 * because the alternative is telling somebody their note does not exist.
 */
export async function searchVisibleNotes(store, scope, rules, overrides, query, prefix, { apart = null, wordStats = false, contentWords = true } = {}) {
  const seen = { started: false };
  try {
    return await searchWithinBudget(store, scope, rules, overrides, query, prefix, seen, apart, wordStats, contentWords);
  } catch (error) {
    // A search that ran out of budget still answers, with nothing and the "still catching up" floor: an error here
    // took the whole answer with it, meaning matches included, and a texted question with it (@seyi, 2026-10-08).
    if (!error?.[BUDGET_EXHAUSTED] || !seen.started) throw error;
    if (typeof store.setExtraOperationCharge === "function") store.setExtraOperationCharge(null);
    return stillCatchingUp({ matchCountIsFloor: false });
  }
}

/** An answer that found nothing because nothing could be asked: never "no notes". */
function stillCatchingUp(extra = {}) {
  return {
    hits: [],
    matchCount: 0,
    matchCountIsFloor: true,
    indexIncomplete: true,
    reducedRecall: false,
    reducedRecallNotes: [],
    degraded: false,
    ...extra,
  };
}

/**
 * `apart`: one path the asker already holds (`related_notes`' seed), answered as if absent by the indexed answers, so
 * the any-word retry runs when the only note holding every word is that one. It only ever narrows an answer.
 */
async function searchWithinBudget(store, scope, rules, overrides, query, prefix, seen, apart = null, wordStats = false, contentWords = true) {
  // Request-scoped metadata on the per-request store, same as `store.actor`:
  // the tool layer never sees `env`, and a fresh store is built per request, so
  // nothing here survives into another tenant's call.
  const budget = createSearchBudget(store.searchSubrequestBudget ?? SEARCH_SUBREQUEST_BUDGET);
  /*
    `activity.md` is not indexed, and that is not an oversight.

    It is a *derivative*: every line in it restates a path and a name that are
    already in the note the line is about. Indexing it would put a second copy
    of the whole corpus's path vocabulary into the index, so a search for a
    project name would return the project's note and then the twenty activity
    lines that mention it — which is the feed burying the notes it exists to
    point at. The file is still a note the owner can read, and `read_activity`
    is how it is queried.
  */
  const isIndexable = isIndexableNote;
  const trace = createSearchTrace();
  trace.set("workspace", store.actor?.workspaceId);
  trace.set("grant", store.actor?.grantId);
  trace.set("client", store.actor?.clientId);
  trace.set("provider", store.provider);
  trace.set("budget", budget.remaining);
  trace.set("prefixed", Boolean(prefix));
  seen.started = true;
  // Logical-delete stores may need a raw read before a conditional write, or
  // extra marker/prefix probes while filtering a list. Their public operation
  // is already prepaid by the search budget; charge only those additional
  // physical calls so the hard Worker ceiling measures what the provider sees.
  if (typeof store.setExtraOperationCharge === "function") {
    store.setExtraOperationCharge(() => {
      if (budget.take(0)) return;
      const error = new Error("search budget exhausted");
      error[BUDGET_EXHAUSTED] = true;
      throw error;
    });
  }
  // A workspace whose object holds its notes is answered by it and nothing else: no index read out of a bucket and no
  // literal scan (decided by the owner, 2026-10-13: only opening or editing a note reads storage). One that cannot
  // answer says search is catching up, never "no notes". The bucket's own index below is for a store with no object.
  let fromObject = null;
  if (answersFromObject(store)) {
    const objectSpan = trace.span("object");
    // Marked in flight, so the meaning warm-up waits for it rather than holding the object first (`wordsFirst.js`).
    fromObject = await wordSearchAsked(store, objectSearchAnswer(store, scope, rules, overrides, query, prefix, trace, { apart, wordStats, contentWords }));
    objectSpan();
  }
  if (fromObject !== null) {
    if (fromObject.busy === true) {
      trace.set("indexed", false);
      trace.set("fast", false);
      trace.set("busy", true);
      logSearchTrace(trace);
      return stillCatchingUp({ busy: true, error: fromObject.error });
    }
    trace.set("indexed", true);
    trace.set("fast", true);
    trace.set("hits", fromObject.hits.length);
    trace.set("matches", fromObject.matchCount);
    trace.set("matchesIsFloor", Boolean(fromObject.matchCountIsFloor));
    trace.set("maintain", "none");
    logSearchTrace(trace);
    reportSearchTiming(store, trace, "fast", fromObject.hits);
    return {
      hits: fromObject.hits,
      matchCount: fromObject.matchCount,
      matchCountIsFloor: Boolean(fromObject.matchCountIsFloor),
      indexIncomplete: false,
      reducedRecall: false,
      reducedRecallNotes: [],
      degraded: false,
      projectionOnly: true,
      ...(fromObject.wordStats ? { wordStats: fromObject.wordStats } : {}),
    };
  }
  if (answersFromObject(store)) {
    trace.set("indexed", false);
    trace.set("fast", true);
    trace.set("maintain", "none");
    logSearchTrace(trace);
    reportSearchTiming(store, trace, "fast", []);
    return stillCatchingUp({ projectionOnly: true });
  }

  const answered = trace.span("answer");
  const found = await searchIndexedNotes(store, {
    // The gateway's own privacy engine, bound to this caller's scope. Passed in
    // rather than imported by that module, because the control plane holds a
    // ported copy of these two — see `search/visible.js` on why injecting them
    // composes two proven-identical implementations rather than inventing a
    // third.
    isVisible: (path) => canSee(path, scope, rules, overrides),
    isIndexable,
    query,
    prefix: folderPrefix(prefix),
    budget,
    // A person asking a question is the one caller allowed to buy a listing,
    // and only when the answer came back empty over an index that believes it
    // is current. See `searchIndexedNotes`: a miss may pay for a listing, a hit
    // never does.
    refreshOnMiss: true,
  });
  answered();

  if (found.indexed) {
    trace.set("indexed", true);
    trace.set("hits", found.hits.length);
    trace.set("matches", found.matchCount);
    trace.set("matchesIsFloor", Boolean(found.matchCountIsFloor));
    trace.set("index", found.index);
    // Read before the maintenance pass is started, because starting it spends
    // its first op synchronously — this number is what the caller waited for,
    // and folding the background half into it would make the trace unable to
    // say which is which.
    trace.set("spent", budget.spent);
    trace.set(
      "maintain",
      await maintainIndexAfter(store, budget, isIndexable, found)
    );
    logSearchTrace(trace);
    reportSearchTiming(store, trace, "index", found.hits, found.refresh, found.refreshWork);
    return {
      hits: found.hits,
      matchCount: found.matchCount,
      matchCountIsFloor: found.matchCountIsFloor,
      indexIncomplete: found.indexIncomplete,
      reducedRecall: Boolean(found.reducedRecall),
      reducedRecallNotes: found.reducedRecallNotes ?? [],
      degraded: false,
    };
  }

  // Recovery: whatever is left of the invocation, spent on the literal scan. A
  // bucket nothing has indexed yet must never be answered "(no matches)" out of
  // an empty index.
  const scanned = trace.span("scan");
  const scan = await scanVisibleNotes(
    store,
    scope,
    rules,
    overrides,
    query,
    prefix,
    budget,
    // The pass that follows is what stops this path from being permanent, and
    // it has to be paid for **before** the scan spends rather than out of what
    // the scan happens to leave. Measured: on the free tier's budget of 40 a
    // 65-note bucket spent 33 ops proving the index was missing and had seven
    // left, one under `DEFERRED_SYNC_FLOOR` — so no pass ran, and the next
    // search scanned again, forever. A recovery path that cannot afford to end
    // itself is not a recovery path.
    DEFERRED_SYNC_FLOOR
  );
  scanned();
  trace.set("indexed", false);
  trace.set("hits", scan.hits.length);
  trace.set("scannedCount", scan.scannedCount);
  trace.set("totalCount", scan.totalCount);
  // The scan runs because there was no index to answer from, so building one is
  // exactly the work worth doing behind this response — and it is the only way
  // a bucket whose first pass could not finish ever stops paying for this path.
  trace.set("spent", budget.spent);
  trace.set(
    "maintain",
    await maintainIndexAfter(store, budget, isIndexable, null)
  );
  logSearchTrace(trace);
  reportSearchTiming(store, trace, "scan", scan.hits);
  return {
    hits: scan.hits,
    matchCount: scan.hits.length,
    matchCountIsFloor: scan.totalCount > scan.scannedCount,
    indexIncomplete: false,
    // The literal scan reads each note's own live text rather than a shard
    // that could be over-cap, so shedding is not a fact about this answer.
    reducedRecall: false,
    reducedRecallNotes: [],
    degraded: true,
    scannedCount: scan.scannedCount,
    totalCount: scan.totalCount,
    totalIsFloor: scan.totalIsFloor,
  };
}

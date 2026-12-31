/** `search_notes`, and ChatGPT's `search` and `fetch`. */

import { positionMemorySearch } from "./notes/positionMemorySave.js";
import { canSee } from "../privacy/engine.js";
import { normalizePath, noteUrl } from "../notes/paths.js";
import { NOTE_INDEX_CHAR_CAP } from "../search/maintain.js";
import { splitReducedRecallNotes } from "../search/visible.js";
import { searchVisibleNotes } from "../search/visibleNotes.js";
import { MEANING_ONLY_LABEL, searchBothWays } from "../search/meaning/serve.js";
import { toolError, toolText } from "./results.js";
import { SEARCH_BUSY_MESSAGE } from "../workspaceStore/searchOutbox.js";
import { reportCountedSearch } from "../search/quality.js";
import { runSearch } from "../search/config/nodes.js";
import { phaseSpent } from "../mcp/phase.js";
import { isCodeResult, markedSearch, UNTRUSTED_LINE } from "../privacy/strangerNotes.js";

export { BOOST_FACTOR, fuseEverywhere } from "../search/fuse.js";
export { AS_ONE_OF_SEVERAL, searchOne } from "../search/config/nodes.js";

/**
 * What `search_notes` finds, before it is written out: the hits (a key with `@name/` in front where it is another
 * workspace's), the counts, and the index's state. One path for an AI client's search and the app's search bar
 * (`http/appSearch.js`; the search revamp, 2026-11-04), run from search's own config (`search/config/searchConfig.json`,
 * its steps in `search/config/nodes.js`; Dev2, 2026-11-21).
 *
 * `only`, from the app's scope picker, narrows the workspaces asked to those it names (`@slug`); without it, the
 * person's setting (`everywhere`) decides, as for an AI client.
 *
 * `boost`, from an assistant's call (`search_notes` with `boost: "@name"`), ranks the named workspace's hits
 * higher and never filters: every workspace the person reaches is still searched, and the answer names them all
 * in `searched`. The named one is reached even when it is the pinned workspace (`PINNED_CONTEXT_NAME`), as `only` reaches it.
 *
 * `askerFirstPerson`, from an assistant's call (`search_notes` with `asker_text`, reduced to this one fact by the
 * dispatcher), says the person's own words were first person when the query it searches for may not be: "Merge across
 * workspaces" then treats the query as first person if its `askerFirstPerson` setting is on (SUPA-212 W4, `fuse.js`).
 *
 * `config` is a Lab draft's search config, to search on it instead of main's.
 *
 * `record`, false from the Lab's try-outs, answers the same and writes no counted row (`reportCountedSearch`): a
 * try-out is not a real search, so it does not count in the search-quality numbers.
 *
 * `onPick` is told what a language model that picked the leader read, or why none did, as counts (`search/topPick.js`).
 * `leaves` names, by its path in its workspace, a note this search leaves out though the person may see it (a bot
 * position's records); it goes with the notes they may not see, before the ranking.
 *
 * The answer carries `searched` (who actually answered, this workspace first, by its `@name`, else "their own
 * workspace") and `unreached` (the names that could not be opened, read or searched).
 */
/** One line for a search's steps (`findNotes`): each step's start after the first, and its time, in ms. */
function logStepTimes(steps) {
  if (steps.length === 0) return;
  const t0 = Math.min(...steps.map((row) => (typeof row.at === "number" ? row.at : Infinity)));
  const start = Number.isFinite(t0) ? t0 : 0;
  const end = Math.max(...steps.map((row) => (typeof row.at === "number" ? row.at - start : 0) + row.ms));
  console.log(JSON.stringify({ event: "step_times", total: end, steps: steps.map((row) => [row.node, typeof row.at === "number" ? row.at - start : null, row.ms]) }));
}

/** A search step's phase name: `search_` and its id in snake case, e.g. `someStep` is `search_some_step`. */
export function searchStepPhase(node) {
  return `search_${String(node).replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;
}

export async function findNotes(store, scope, rules, overrides, query, prefix = "", { only = null, boost = null, askerFirstPerson = false, config = undefined, log = null, record = true, leaves = undefined, page = undefined, onPick = undefined } = {}) {
  store.lastSearch = null;
  // The one counted row for this search is written from here, after the answer is fused (`search/quality.js`).
  store.searchRowPending = true;
  try {
    // Each step's start and time, one line per search (`step_times`): where a live search's time goes, step by step,
    // with no word of the query or of a note in it.
    const steps = [];
    const keep = (row) => {
      if (row && typeof row.node === "string" && typeof row.ms === "number") {
        steps.push(row);
        // The same step's time in the MCP entry point too, as `phase:search_<step>`, so a slow search's tail splits by step (embed, words, rerank, snippets...) in
        // `mcp_entry`, which the timings workflow reads, and not only in a log line nobody aggregates.
        if (row.ok !== false) phaseSpent(store, searchStepPhase(row.node), row.ms);
      }
      if (log) log(row);
    };
    // A bench run's draft (`search/config/benchDraft.js`) when no config is named.
    const chosen = config ?? store.searchConfig
    const answer = await runSearch({ store, scope, rules, overrides, query, prefix, only, boost, askerFirstPerson, leaves, page, onPick, ...(chosen ? { config: chosen } : {}), log: keep });
    logStepTimes(steps);
    if (record) reportCountedSearch(store, answer.hits.map((hit) => hit.key));
    return answer;
  } finally {
    store.searchRowPending = false;
  }
}


/**
 * The line a group chat's search puts under a private note's hit (`PRIVATE_HIT_LINE`), so its Tex keeps the note out
 * of the group unless the asker names it (`Supa-Media/tex:tex/gateway/agent/roomCheck.js`; Dev2, 2026-11-28). Only the group
 * client is told (`session.js` `markPrivate`): everywhere else it would only be noise.
 */
export const PRIVATE_HIT_LABEL = "private note";

export async function toolSearchNotes(store, scope, rules, overrides, query, prefixArg, { boost, askerFirstPerson = false, markPrivate = false } = {}) {
  if (!query || typeof query !== "string") return toolError("query required");
  const asked = prefixArg ? normalizePath(prefixArg) : "";
  if (prefixArg && asked === null) return toolError("invalid prefix: pass a folder path, like projects/, or leave prefix out");
  // A position's records are searched only as that position (`notes/positionMemorySave.js`).
  const memory = await positionMemorySearch(store, asked);
  if (memory.refusal) return toolError(memory.refusal);
  const { prefix, keep } = memory;
  // Left out before anything is ranked: one taken off a finished list would leave a gap where it had pushed a note out.
  const found = await findNotes(store, scope, rules, overrides, query, prefix, { boost, askerFirstPerson, leaves: (path) => !keep(path) });
  // Busy is never "no matches": an unserved word search, or a meaning-only search that could not run, says it could
  // not search (SUPA-461 design.md 2.5). Word hits still come back when only meaning is busy.
  if (found.busy === true) return toolError(found.error ?? SEARCH_BUSY_MESSAGE);
  if (found.meaningBusy === true && found.hits.length === 0) return toolError(SEARCH_BUSY_MESSAGE);
  const hits = found.hits.map(({ key: path, snippets, title, meaningOnly, private: held }) => {
    const key = markPrivate && held === true ? `${path}\n    (${PRIVATE_HIT_LABEL})` : path;
    return meaningOnly
      ? // Found by what it is about, not by the words typed: said so, so an
        // agent does not quote the snippet as if it carried the term.
        `${key}\n    (${MEANING_ONLY_LABEL})\n${(snippets.length ? snippets : [title])
          .map((line) => `    ${line}`)
          .join("\n")}`
      : snippets.length
      ? `${key}\n${snippets.map((line) => `    ${line}`).join("\n")}`
      : // Indexed, then edited: it matched when it was indexed and its current
        // text does not carry the term. The title was actually read; a snippet
        // here would be invented.
        `${key}\n    ${title}`;
  });
  // An empty search is the moment an agent decides the context is useless and
  // answers from its own head. It is almost always the wrong conclusion — the
  // note exists under a word the user would have used and this query did not —
  // so the miss says what to try instead of stopping the sentence at "no".
  let out = hits.length
    ? `${found.matchCount}${found.matchCountIsFloor ? "+" : ""} matching note${
        found.matchCount === 1 && !found.matchCountIsFloor ? "" : "s"
      }${hits.length < found.matchCount ? ` — the ${hits.length} best shown` : ""}\n\n${hits.join(
        "\n\n"
      )}`
    : "(no matches)\n\nA miss usually means the wrong word rather than the wrong assumption — " +
      (found.meaning === "off"
        ? "this searches the words in the notes, not their meaning. "
        : "this searched the words in the notes and what they are about, and nothing was close. ") +
      "Before concluding it is not " +
      "written down: try the term the user would have typed, drop the prefix if you passed " +
      "one, or call orient / list_notes to see which folders exist. And if the note is long, " +
      `a note is indexed by its opening ${NOTE_INDEX_CHAR_CAP.toLocaleString("en-US")} characters, ` +
      "so a term deep inside a saved session or a long log will not match here even though " +
      "read_note returns the whole file.";
  // The floor, in the language the census and orient already use. Deliberately
  // no number: how many notes are still unindexed is a fact about the whole
  // bucket, private notes included, and this connection may not be able to see
  // them.
  if (found.meaningBusy === true) {
    out += "\n\n[meaning matches are missing: Search is catching up, so nothing was searched by meaning. Try again in a few seconds.]";
  }
  if (found.indexIncomplete) {
    out +=
      "\n\n[note: the search index is still catching up on this context, so these results may " +
      "be incomplete — searching again continues the backfill]";
  }
  // Distinct from the banner above on purpose (`docs/decisions/search.md`,
  // sizing section): that one resolves by searching again, and this one does
  // not — a channel-day note past the index's per-shard capacity keeps
  // exactly one summary document until the note itself shrinks or the index
  // gets more room. Named rather than counted, and only the notes this
  // caller may already see: `found.reducedRecallNotes` is pre-filtered by
  // `isVisible`, the same as every hit above it.
  if (found.reducedRecall && found.reducedRecallNotes?.length) {
    // Bounded for the same reason `orient`'s copy is: unbounded, a mailbox
    // that sheds by the day turns a one-hit answer into 23,000 characters of
    // warning, which buries the hits this search did find. The overflow is
    // counted rather than dropped — see `RENDERED_RECALL_NOTE_LIMIT`.
    const { shown, rest } = splitReducedRecallNotes(found.reducedRecallNotes);
    out +=
      "\n\n[note: these notes hold more messages than the search index can keep in full, so a " +
      "term that appeared only in a message it had to drop will not surface here even though " +
      "the note itself still exists and read_note always returns it whole — a miss on one of " +
      `these is not proof the content is gone, only that this search cannot reach all of it: ` +
      `${shown.join(", ")}${rest ? ` (+${rest} more)` : ""}]`;
  }
  if (found.degraded && (found.totalCount > found.scannedCount || found.totalIsFloor)) {
    out += `\n\n[note: scanned ${found.scannedCount} of ${found.totalCount}${
      found.totalIsFloor ? "+" : ""
    } notes — narrow with a prefix if needed]`;
  }
  if (found.crossWorkspace) {
    out +=
      '\n\nA path that starts with @name/ is in that workspace: pass context: "@name" with its path to read_note, or to any other tool, to reach it.';
  }
  // Last, so the list of workspaces a search read is what an agent sees at the end of its answer. Left off a
  // one-workspace search, so that search's text stays byte-identical to what other clients have always read.
  const askedBoost = typeof boost === "string" && boost.trim() !== "";
  // A workspace that could not be opened is always named, so a miss is never told as covering it.
  if (found.searched.length > 1 || askedBoost || found.unreached.length > 0) {
    out += `\n\nSearched: ${found.searched.join(", ")}.`;
    if (found.unreached.length > 0) out += ` Not reachable just now, so not searched: ${found.unreached.join(", ")}.`;
  }
  // A hit out of a saved code result shows a stranger's words (`privacy/strangerNotes.js`).
  const stranger = strangerAmong(found.hits);
  const text = toolText(stranger ? `${UNTRUSTED_LINE}\n\n${out}` : out);
  return markedSearch(found.unreached.length > 0 ? { ...text, searched: found.searched, unreached: found.unreached } : { ...text, searched: found.searched }, stranger);
}

/** Whether any hit is a saved code result: its text said so where it was read, else its path does. */
export const strangerAmong = (hits) => hits.some((hit) => hit.untrusted === true || isCodeResult(hit.key));

/** The first heading if the note has one, else its filename. */
export async function toolOpenAiSearch(store, scope, rules, overrides, query, prefixArg) {
  if (!query || typeof query !== "string") return toolError("query required");
  const asked = prefixArg ? normalizePath(prefixArg) : "";
  if (prefixArg && asked === null) return toolError("invalid prefix: pass a folder path, like projects/, or leave prefix out");
  const memory = await positionMemorySearch(store, asked);
  if (memory.refusal) return toolError(memory.refusal);
  const { prefix, keep } = memory;
  store.lastSearch = null;
  store.searchRowPending = true;
  let found;
  try {
    found = await searchBothWays(
      store,
      () => searchVisibleNotes(store, scope, rules, overrides, query, prefix),
      { query, scope, isVisible: (path) => canSee(path, scope, rules, overrides) && (!prefix || path === prefix || path.startsWith(`${prefix}/`)) },
    );
    if (found.busy === true) return toolError(found.error ?? SEARCH_BUSY_MESSAGE);
    if (found.meaningBusy === true && found.hits.length === 0) return toolError(SEARCH_BUSY_MESSAGE);
    const keptHits = found.hits.filter((hit) => keep(hit.key));
    found = { ...found, hits: keptHits };
    reportCountedSearch(store, keptHits.map((hit) => hit.key));
  } finally {
    store.searchRowPending = false;
  }
  const hits = found.hits;
  // Titles come from the text already fetched for the snippets, so a result
  // costs no read of its own. This used to spend a second GET per hit, which
  // doubled the most expensive part of the old scan.
  const results = hits.map(({ key, title, snippets }) => ({
    id: key,
    title,
    text: (snippets.length ? snippets.join(" … ") : title).slice(0, 400),
    url: noteUrl(key),
  }));
  // The answer is JSON a client parses, so the mark is the flag alone, never a line in it.
  return markedSearch(toolText(JSON.stringify({ results })), strangerAmong(hits));
}

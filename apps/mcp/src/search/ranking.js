/**
 * THE KNOBS SEARCH RANKS BY (Dev2, 2026-11-21: "we should probably have like a place in lab to edit like our search
 * config"). Each was a constant in the file that used it; each is now a setting of a step in search's own config
 * (`config/searchConfig.json`), which the live gateway reads and a Lab draft can change:
 *
 *   rrfK          the reciprocal-rank constant: a hit at rank r adds 1 / (rrfK + r + 1). The usual 60.
 *   loosePenalty  places a loose (any-word) word hit is counted lower across workspaces (10).
 *   titleWeight   the bonus for each share of the query's terms a hit's title or file name holds (1/305).
 *   phraseBonus   the bonus when the whole query is a phrase in the hit's title or file name (1/122).
 *   snippetPhraseBonus  the same bonus when the phrase is only in its text (1/122 on main; a note quoting the
 *                 question, a saved chat or a hand-off, earns it there).
 *   boostFactor   the multiplier a workspace a caller names with `boost` gets (1.2).
 *   mineBoostFactor  the same multiplier when the query is first person ("my", "I", "me": `fuse.js`
 *                 `firstPersonQuery`), never below boostFactor (1.2 on main: no different).
 *   staffMineBoostFactor  mineBoostFactor for a staff caller (an owner or editor of @context-lc, `nodes.js`
 *                 `staffCaller`), so a stronger first-person boost goes to staff first (1.2 on main: no different).
 *   askerFirstPerson  1: a search whose asker's own message was first person (`search_notes`'s `asker_text`) takes the
 *                 first-person boost even when the query lost the "I"; 0 (main): only the query decides.
 *   meaningFloor  the closeness a note found only by meaning needs once the words found a note with every word (0.5).
 *   looseReads    notes found only by meaning one search may add when no note held every word (6).
 *   hits          most hits a search across every workspace shows (12).
 *   logPrior      what an archived note or a log scores, as a share of a live note with the same evidence (0.5).
 *   inboxPrior    the same for a note captured in the Inbox and not yet filed, outside its log folders (1 on main).
 *   rerankTop     how many of the finished list's first notes the reranker reads (`rerank.js`): the 12 shown and the
 *                 next 18, which can climb onto it (30).
 *   rerankWeight  the places a note climbs for each unit the reranker's log-odds for it are higher (1.5).
 *   rerankChars   how much it reads of each note, its path, title, opening and snippets together (900).
 *   leadChars     how much of that is the note's opening (500); 0 reads its path and snippets alone.
 *   rerankWait    how long, in ms, a search waits for it before answering in the order it had (1,500).
 *   judgeModel    which language model then picks the leader (`topPick.js`): 0 none (main), 1 GLM on Workers AI, 2 Claude
 *                 Haiku; judgeTop, how many of the first notes it reads (12); judgeWait, how long, in ms, a search waits (2,000).
 *   sharedWords   1 or 2: across workspaces, every word hit is scored on one BM25 scale, every workspace's statistics
 *                 pooled (`sharedWords.js`); 2 (main) also keeps the all-words-first rules (loose demotion, meaning
 *                 floor and budget), which 1 drops; 0: each workspace's own word rank, a loose hit counted lower.
 *   openMine, openPeople, openAi  how much a note's opens raise it ("Opened before", `opens.js`): the searcher's own
 *                 opens in the app, everyone else's, and AI clients' reads, each as weight x log2(1 + opens).
 *   workspaceWeight  above 0: each workspace's hits weighed by its share of the best shared-scale evidence, never
 *                 below this floor (0 on main: weighing lowered the split bench).
 *
 * In one workspace, each step that filters, merges or ranks reads its own (`IN_WORKSPACE_STEPS`); "Merge across
 * workspaces" (`fuse`) ranks every workspace's hits together by its own.
 */
import searchConfig from "./config/searchConfig.cjs";

const { SEARCH_SETTINGS_BOUNDS, settingProblem, settingsOf } = searchConfig;

/** The ranking knobs' names: every search setting but the three person-facing ones (`settings.js`). */
export const RANKING_KNOBS = Object.freeze(Object.keys(SEARCH_SETTINGS_BOUNDS).filter((name) => !["minScore", "extraNotes", "snippetChars"].includes(name)));

const knobsOf = (settings) => Object.freeze(Object.fromEntries(RANKING_KNOBS.filter((name) => name in settings).map((name) => [name, settings[name]])));

/**
 * One workspace's ranking, as main's config sets it (the steps "Close meaning only" `floor`, "Merge" `merge`, "Title and
 * phrase" `title`, "Lower logs and archive" `prior` and "Meaning-only budget" `budget`): what every caller not on the
 * search graph ranks by.
 */
export const IN_WORKSPACE_STEPS = Object.freeze(["floor", "merge", "title", "prior", "opens", "budget"]);
export const DEFAULT_RANKING = knobsOf(Object.assign({}, ...IN_WORKSPACE_STEPS.map((id) => settingsOf(id))));

/** The ranking across workspaces, as main's config sets it (`fuse`). */
export const FUSE_RANKING = knobsOf(settingsOf("fuse"));

/**
 * A ranking: `base` with `over`'s knobs laid on it, each checked. A knob that is unknown or out of bounds is left
 * as `base` has it rather than used, so a search always runs.
 */
export function rankingOf(over = null, base = DEFAULT_RANKING) {
  if (!over || typeof over !== "object") return base;
  const out = { ...base };
  for (const [name, value] of Object.entries(over)) if (RANKING_KNOBS.includes(name) && settingProblem(name, value) === null) out[name] = value;
  return Object.freeze(out);
}

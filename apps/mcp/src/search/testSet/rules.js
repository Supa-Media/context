/**
 * The search Test Set's rules, with no storage (docs/decisions/search/search-suite.md): what a sealed search case
 * must hold, the counts anyone may see, the caps on runs and the verdict. Moved here from Tex's eval service on
 * 2026-11-29, when Tex left this repository: search is Context's, so its gate is too.
 *
 * A search case asks: given a query, as a person in a context, do the expected notes come back first? Its words (the
 * query, the notes) are handed only to main's search Test Set workflow, which ranks them and sends back ranks; the
 * door answers with pass or fail and counts, never a word.
 */

export const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** A full commit id. */
export const SHA = /^[0-9a-f]{40}$/;
/** A note's address as the gateway names it: `@context/path.md`. */
export const SEARCH_ADDRESS = /^@[a-z0-9][a-z0-9-]*\/.+\.md$/;
const CONTEXT = /^@[a-z0-9][a-z0-9-]*$/;
/** The largest search case kept, in bytes of its JSON. */
export const MAX_SEARCH_BYTES = 200_000;
const MAX_QUERY = 300;
const MAX_EXPECT = 5;
/** Runs allowed: one a commit, ten different changes a pull request, a thousand a day (UTC). */
export const CAPS = Object.freeze({ commit: 1, pr: 10, day: 1000 });
/** How long a run with no verdict may still be running: past the gate job's 75-minute timeout, it has ended. */
export const UNFINISHED_AFTER_MS = 90 * 60 * 1000;

export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

const isAddress = (a) => typeof a === "string" && SEARCH_ADDRESS.test(a);

/** What is kept of a search case: its shape checked, nothing changed. A sentence when it can't be kept, else null. */
export function searchProblemWith(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return "not a search case";
  if (!ID.test(String(c.id ?? ""))) return "its id must be lowercase letters, digits and dashes";
  if (c.set !== "test") return 'only Test search cases live here: set must be "test"';
  if (typeof c.query !== "string" || c.query.length < 1 || c.query.length > MAX_QUERY) return `its query must be 1 to ${MAX_QUERY} characters`;
  if (typeof c.as !== "string" || c.as.length < 1 || c.as.length > 80) return "it must name who searches (as)";
  if (c.in !== undefined && c.in !== null && !(typeof c.in === "string" && CONTEXT.test(c.in))) return "in must name a context as @name, or be left out";
  if (!Array.isArray(c.expect) || c.expect.length < 1 || c.expect.length > MAX_EXPECT) return `it must expect 1 to ${MAX_EXPECT} notes`;
  if (!c.expect.every(isAddress)) return "each expected note must be an address as @context/path.md";
  if (c.forbid !== undefined && (!Array.isArray(c.forbid) || !c.forbid.every(isAddress))) return "forbid must list notes as @context/path.md";
  if (c.kind !== undefined && !(typeof c.kind === "string" && ID.test(c.kind))) return "kind must be a short slug of lowercase letters, digits and dashes";
  if (!c.notes || typeof c.notes !== "object" || Array.isArray(c.notes)) return "it has no notes";
  for (const [address, body] of Object.entries(c.notes)) {
    if (!isAddress(address)) return "each note is keyed as @context/path.md";
    if (typeof body !== "string") return "each note is text";
  }
  if (new TextEncoder().encode(JSON.stringify(c)).length > MAX_SEARCH_BYTES) return `it is over ${MAX_SEARCH_BYTES} bytes`;
  return null;
}

/** Counts with no words: how many cases, and how many of each kind (a slug, never a query). */
export function searchCounts(cases) {
  const byKind = {};
  for (const c of cases) {
    const kind = c.kind ?? "none";
    byKind[kind] = (byKind[kind] ?? 0) + 1;
  }
  return { cases: cases.length, byKind };
}

/** Whether one more run may start, given what already ran; the reason when not. */
export function mayRun({ commit, pr, sameChange, day }) {
  if (commit >= CAPS.commit) return { ok: false, why: `this commit already had its ${CAPS.commit} search Test Set run` };
  if (!sameChange && pr >= CAPS.pr) return { ok: false, why: `this pull request already ran ${CAPS.pr} different changes on the search Test Set` };
  if (day >= CAPS.day) return { ok: false, why: `the search Test Set already ran ${CAPS.day} times today (UTC)` };
  return { ok: true };
}

/**
 * The gate: every case the run was handed, scored on the change and on main, where each answer is `{ id, rank }`
 * (1 first, null when the expected note did not come back). A case with no answer is a miss. It passes when the change
 * puts the expected note first at least as often as main does ("can't merge if right-note-first drops"); an empty set
 * passes, and says so by its total.
 */
export function searchVerdict(ids, branch, main) {
  const ranks = (rows) => {
    const byId = new Map();
    for (const r of Array.isArray(rows) ? rows : []) if (r && typeof r.id === "string" && !byId.has(r.id)) byId.set(r.id, r.rank);
    return byId;
  };
  const count = (side, inTop) => ids.filter((id) => typeof side.get(id) === "number" && inTop(side.get(id))).length;
  const b = ranks(branch);
  const m = ranks(main);
  const isFirst = (rank) => rank === 1;
  const isTop5 = (rank) => Number.isInteger(rank) && rank >= 1 && rank <= 5;
  const first = count(b, isFirst);
  const mainFirst = count(m, isFirst);
  return { pass: first >= mainFirst, total: ids.length, first, mainFirst, top5: count(b, isTop5), mainTop5: count(m, isTop5) };
}

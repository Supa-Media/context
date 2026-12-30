/**
 * Who a copy, a move or an archive would newly open something to: the one question asked before any of them is made,
 * so the person can be told first (Seyi, 2026-12-24: "we should just make sure people are aware").
 *
 * This half is pure, over the access rows as they are judged (`workspaceStore/accessRows.js` `judgedAccessRows`, and
 * `accessRowsOf` in `apps/convex/functions/lib/nodes/accessRows.ts`, which build the same rows), so the workspace
 * object and the control plane answer alike. It says which settings to compare; `lib/nodes/opening.ts` there turns them
 * into people. Nothing is written.
 *
 * A pair `{was, there}` is one setting something is seen by now, and the one it would be seen by. Every setting in what is
 * copied or moved gives one, so the answer can say whether somebody would open all of it or some. The two are the same
 * where nothing changes:
 *
 *  - a row with a setting of its own that is moved: it keeps it;
 *  - a move into a group chat's folder: the move answers for itself, as it did.
 *
 * An owner's row that isn't open to the team stays private to owners in a folder that is; `kept` marks a copy of one, so
 * the owner can be told. `refused` marks what will be
 * refused (`moveOutcome` in `landing.js`, `copyAccess.ts`), so nobody is asked to confirm it: such a row there by
 * anybody else, and anything out of a group chat's folder (`chat`). `viewersRefused`: only to somebody who may just
 * view it where it is.
 *
 * @typedef {{ base: "private" | "team" | null, grantees: { kind: string, id: string, role?: string }[], at: string | null, sealed: boolean }} Setting
 * @typedef {{ was: Setting, there: Setting, refused?: "copy" | "move" | "archive" | "chatCopy" | "chatMove", viewersRefused?: boolean, kept?: boolean }} Pair
 */

const parentOf = (path) => path.split("/").slice(0, -1).join("/");
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const has = (row) => row.sealed === true || (row.base !== undefined && row.base !== null) || row.grantees.length > 0;

/** Owners alone. */
const OWNERS = { base: "private", grantees: [], at: null, sealed: false };

/** @returns {Setting} */
function settingOf(row, sealed) {
  return {
    base: sealed ? null : (row.base ?? null),
    grantees: row.sealed === true ? [] : row.grantees.map(({ kind, id, role }) => ({ kind, id, ...(role === undefined ? {} : { role }) })),
    at: row.path,
    sealed,
  };
}

/** The setting that governs `path`: its own row's, else the nearest folder's above it, else none (owners alone). */
export function governing(rows, path) {
  const sealedAt = rows.find((row) => row.sealed === true)?.path ?? null;
  const sealed = sealedAt !== null && within(path.toLowerCase(), sealedAt.toLowerCase());
  for (let at = path; at !== ""; at = parentOf(at)) {
    const row = rows.find((one) => one.path === at && (at === path || one.kind === "folder") && has(one));
    if (row !== undefined) return settingOf(row, sealed);
  }
  return { base: null, grantees: [], at: null, sealed };
}

/** Whether a folder's setting lets in anybody `was` doesn't name (`landing.js` `opensToSomebodyNew`, over settings). */
const opensWider = (was, there) =>
  there.base === "team" || there.grantees.some((grantee) => !was.grantees.some((other) => other.kind === grantee.kind && other.id === grantee.id));

/** @returns {Pair} */
function pairOf(was, there, { action, owner, keeps }) {
  if (keeps || was.at === there.at) return { was, there: was };
  const copying = action === "copy";
  if (was.sealed && (copying || !there.sealed)) return { was, there, refused: copying ? "chatCopy" : "chatMove" };
  if (there.sealed && !copying) return { was, there: was };
  if (was.base === "team") return { was, there };
  if (owner) return there.base === "team" ? { was, there: OWNERS, ...(copying ? { kept: true } : {}) } : { was, there };
  if (there.base === "team") return { was, there, refused: action };
  return { was, there, ...(!copying && opensWider(was, there) ? { viewersRefused: true } : {}) };
}

/**
 * @param {readonly object[]} rows the judged access rows
 * @param {{ action: "move" | "copy" | "archive", items: { from: string, to: string }[], owner: boolean }} asked
 * @returns {Pair[]}
 */
export function openingPairs(rows, { action, items, owner }) {
  const pairs = [];
  const seen = new Set();
  for (const { from, to } of items) {
    // An archived folder joins the one already at its place there, whose own setting then decides.
    const there = action === "archive" && rows.some((row) => row.kind === "folder" && row.path === to) ? governing(rows, to) : governing(rows, parentOf(to));
    const own = rows.some((row) => row.path === from && has(row));
    // A copy takes nothing with it: what is under a copied folder follows the new one, its own setting left behind.
    const inside = rows.filter((row) => row.path.startsWith(`${from}/`) && has(row)).map((row) => ({ was: governing(rows, row.path), keeps: action !== "copy" }));
    for (const { was, keeps } of [{ was: governing(rows, from), keeps: action !== "copy" && own }, ...inside]) {
      const key = `${was.at} ${keeps ? was.at : there.at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push(pairOf(was, there, { action, owner, keeps }));
    }
  }
  return pairs;
}

/**
 * The folders these leave, each with the setting it is seen by: a notice about a move says the item will no longer be
 * there. A copy leaves nothing.
 *
 * @returns {{ path: string, setting: Setting }[]}
 */
export function openingLeaves(rows, { action, items }) {
  if (action === "copy") return [];
  const folders = new Set(items.filter(({ from, to }) => parentOf(from) !== parentOf(to)).map(({ from }) => parentOf(from)));
  return [...folders].map((path) => ({ path, setting: governing(rows, path) }));
}

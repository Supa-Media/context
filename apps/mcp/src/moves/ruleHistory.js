/**
 * What a path was read by at a rules version, from the rule-visibility history rows (`ws_rule_vis` in
 * `workspaceStore/moveLog.js`, sent with a repair page to `lib/nodes/movedLinks.ts` and `lib/nodes/movedNames.ts`).
 * One fold for the object and the control plane, so both judge rule 8 at a move the same way.
 */

import { narrowerVisibility } from "../privacy/engine.js";

/**
 * `rows` are `{kind: "folder"|"note", path, rv, vis, active}` events, newest wins at or before `rv`. Note overrides
 * fold by NFC case-fold; every narrowing override among them (private or group) applies, combined with an exact
 * override; a `team` override never folds. Folders take the deepest matching prefix whose latest event is active;
 * a tombstone on a longer prefix stays as a rules version. Default private at version 0.
 *
 * @param {readonly {kind: string, path: string, rv: number, vis: string, active?: number | boolean}[]} rows
 * @param {string} path
 * @param {number} rv
 * @returns {{vis: string, rv: number}}
 */
export function ruleVisAtRows(rows, path, rv) {
  if (!Array.isArray(rows) || typeof path !== "string" || path === "") return { vis: "private", rv: 0 };
  let tombstone = 0;
  const folded = path.normalize("NFC").toLowerCase();
  const latest = new Map();
  for (const row of rows) {
    if (row.kind !== "note" || Number(row.rv) > rv || typeof row.path !== "string") continue;
    if (row.path.normalize("NFC").toLowerCase() !== folded) continue;
    const held = latest.get(row.path);
    if (held === undefined || Number(row.rv) > Number(held.rv)) latest.set(row.path, row);
  }
  let exact = null;
  let narrow = null;
  let activeRv = 0;
  for (const [notePath, row] of latest) {
    const active = row.active !== false && Number(row.active) !== 0;
    if (!active) { tombstone = Math.max(tombstone, Number(row.rv)); continue; }
    if (notePath === path) exact = row;
    if (row.vis === "team") continue;
    narrow = narrow === null ? row.vis : narrowerVisibility(narrow, row.vis);
    activeRv = Math.max(activeRv, Number(row.rv));
  }
  if (exact !== null || narrow !== null) {
    let effective;
    if (exact?.vis === "private") effective = "private";
    else if (narrow === null) effective = exact.vis;
    else if (exact === null || exact.vis === "team") effective = narrow;
    else effective = narrowerVisibility(narrow, exact.vis);
    return { vis: effective, rv: Math.max(activeRv, exact === null ? 0 : Number(exact.rv), tombstone) };
  }
  const folders = new Map();
  for (const row of rows) {
    if (row.kind !== "folder" || Number(row.rv) > rv || typeof row.path !== "string") continue;
    if (path !== row.path && !path.startsWith(`${row.path}/`)) continue;
    const held = folders.get(row.path);
    if (held === undefined || Number(row.rv) > Number(held.rv)) folders.set(row.path, row);
  }
  for (const row of [...folders.values()].sort((a, b) => b.path.length - a.path.length)) {
    const active = row.active !== false && Number(row.active) !== 0;
    if (active) return { vis: row.vis, rv: Math.max(tombstone, Number(row.rv)) };
    tombstone = Math.max(tombstone, Number(row.rv));
  }
  return { vis: "private", rv: tombstone };
}

/**
 * The rules a note or folder is read by once it is back from the trash (`treeWrites.js` `restore`;
 * `docs/decisions/storage-and-credentials/object-row-writes.md`, "What comes back from the trash keeps its access").
 *
 * Its access records go with its row, so where the object renders its own rules they are rendered again. Where it does
 * not, the rules held are kept, each one naming it in the trash is added at the name it came back to, and a row with
 * an access record no rule tells is private until the next push.
 */

import { narrowerVisibility } from "../privacy/engine.js";
import { keepRules } from "./accessWrite.js";

/** `rows`: the rows at the names they now have; `set`: what `judgingSet` answers. Returns whether any rules were kept. Inside the restore's transaction. */
export function keepRulesOfRestored(ctx, { from, to, rows }, set) {
  if (set !== null) {
    keepRules(ctx, set.version);
    return true;
  }
  const records = new Set((ctx.access?.set()?.rows ?? []).map((row) => `${row.kind}:${row.token}`));
  const own = rows.filter((row) => records.has(`${row.kind}:${row.noteId ?? row.id}`));
  let kept = false;
  for (const audience of ["member", "guest"]) {
    const held = ctx.rows.rules(audience);
    if (held === null) continue;
    const back = (list, field, kind) => {
      const out = new Map(list.map((entry) => [entry[field], entry.visibility]));
      for (const entry of list) {
        if (entry[field] !== from && !entry[field].startsWith(`${from}/`)) continue;
        const path = `${to}${entry[field].slice(from.length)}`;
        out.set(path, narrowerVisibility(out.get(path), entry.visibility));
      }
      for (const row of own) if (row.kind === kind && !out.has(row.path)) out.set(row.path, "private");
      return out.size === list.length && list.every((entry) => out.get(entry[field]) === entry.visibility) ? list : [...out].map(([path, visibility]) => ({ [field]: path, visibility }));
    };
    const folders = back(held.folders, "prefix", "folder");
    const notes = back(held.notes, "path", "file");
    if (folders === held.folders && notes === held.notes) continue;
    ctx.rows.putRules({ ...held, folders, notes }, audience);
    kept = true;
  }
  return kept;
}

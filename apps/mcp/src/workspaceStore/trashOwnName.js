/**
 * The rules at the old name of what is in the trash, as far as they speak for it (`docs/decisions/
 * storage-and-credentials/object-row-writes.md`, "What comes back from the trash keeps its access").
 *
 * Rules name rows by path, and another row may have had the name since. So a rule at a name in the trash counts only as
 * far as it shows the row there to nobody its own setting does not or, where it has none, nobody the folder above does
 * not. A rule at a name nothing in the trash came from is not its at all.
 *
 * With no access set held, the rule is all there is, and is left. Pure over a `sql` with the Durable Object's shape.
 */

import { effectiveVisibility, narrowerVisibility, PrivacyOverrides } from "../privacy/engine.js";
import { renderAccess } from "../privacy/rowAccess.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const first = (cursor) => all(cursor)[0] ?? null;
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** What the row at `path` reads as by its own setting: undefined where it has none, null where there is no such row. */
function ownOf(sql, path, kind, audience) {
  const row = first(sql.exec("SELECT id, note_id FROM ws_rows WHERE gone = 0 AND path = ? AND kind = ? LIMIT 1", path, kind));
  if (row === null) return null;
  const token = row.note_id ?? row.id;
  const held = first(sql.exec("SELECT base, grantees FROM ws_access WHERE token = ? AND kind = ?", token, kind));
  if (held === null) return undefined;
  const { rules, overrides } = renderAccess([{ path, noteId: token, kind, base: held.base ?? undefined, grantees: JSON.parse(held.grantees) }], audience);
  return rules[0]?.vis ?? [...overrides.values()][0];
}

/**
 * `live` (`{rules, overrides}`) with the rules at `name` and below it taken only as far as they speak for what was
 * trashed from there. `at`: the path a name's row has now. `live` itself where that changes nothing.
 */
export function ownNamesOnly(sql, live, name, at, audience = "member") {
  const folders = live.rules.filter((rule) => under(rule.prefix, name));
  const notes = [...live.overrides].filter(([path]) => under(path, name));
  if (folders.length === 0 && notes.length === 0) return live;
  if (first(sql.exec("SELECT 1 AS held FROM ws_meta WHERE name = 'access:set'")) === null) return live;
  const rules = live.rules.filter((rule) => !under(rule.prefix, name));
  const overrides = new PrivacyOverrides();
  for (const [path, vis] of live.overrides) if (!under(path, name)) overrides.set(path, vis);
  let changed = false;
  const settled = (path, kind, vis) => {
    const own = ownOf(sql, at(path), kind, audience);
    const kept = own === null ? undefined : narrowerVisibility(vis, own ?? effectiveVisibility(path, rules, overrides));
    if (kept !== vis) changed = true;
    return kept;
  };
  // From the top down, so each is judged under the folders above it as they were settled.
  for (const rule of folders.sort((a, b) => a.prefix.length - b.prefix.length)) {
    const vis = settled(rule.prefix, "folder", rule.vis);
    if (vis !== undefined) rules.push({ ...rule, vis });
  }
  for (const [path, was] of notes) {
    const vis = settled(path, "file", was);
    if (vis !== undefined) overrides.set(path, vis);
  }
  return changed ? { rules, overrides } : live;
}

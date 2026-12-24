/**
 * The folder whose setting each thing in the trash was read by (`docs/decisions/storage-and-credentials/
 * object-row-writes.md`, "What comes back from the trash keeps its access"): the nearest folder above it with a
 * setting, or its top folder where none had one, kept by the workspace object in the transaction that trashes it.
 *
 * While that folder stands where it stood, with a setting, what is in the trash follows it, as a live note does. Once
 * it has moved, gone or lost its setting, its old path says nothing about the note any more (another folder may stand
 * there), so the note is read by the folder's own setting where that is still the team's, and is private otherwise.
 *
 * A folder between the two that is open to more people than the recorded one was not there when the note was trashed, or
 * was opened since, so it does not speak for the note either.
 *
 * What has no record here (trashed before the object kept them, or by the control plane) is not known to have been the
 * team's, so it is read as one whose folder is gone.
 *
 * Pure over a `sql` with the Durable Object's shape, as `rows.js` is. The table is made on first use.
 */

import { PrivacyOverrides } from "../privacy/engine.js";
import { TRASH_ROOT } from "./treeOps.js";

/** `trash`: where what was trashed is in the trash. `token` is empty once the folder's setting was seen gone: a later one is another's. */
const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_trash_covers (trash TEXT PRIMARY KEY, token TEXT NOT NULL, path TEXT NOT NULL, held INTEGER NOT NULL)`;

/** `held`: the folder has an access record, a rule names it and no record does (a push part way), or neither. */
const RECORD = 2;
const RULE = 1;
const NONE = 0;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const first = (cursor) => all(cursor)[0] ?? null;
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** What covers `path` now: `{token, path, held}`, or null at the top of the tree, where nothing does. `tokens`: the folders with an access record. */
export function coverAbove(ctx, path, tokens) {
  const named = new Set((ctx.rows.rules("member")?.folders ?? []).map((folder) => folder.prefix));
  let top = null;
  for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) {
    const row = ctx.rows.byPath(folder);
    const token = row === null ? "" : (row.noteId ?? row.id);
    top = { token, path: folder, held: tokens.has(token) ? RECORD : named.has(folder) ? RULE : NONE };
    if (top.held !== NONE) return top;
  }
  return top;
}

/** `as` (`{rules, overrides}`) with `item` (`{path, kind}`) private. */
export function closedAt(as, item) {
  if (item.kind === "folder") return { rules: [...as.rules.filter((rule) => rule.prefix !== item.path), { prefix: item.path, vis: "private" }], overrides: as.overrides };
  const overrides = new PrivacyOverrides();
  for (const [key, vis] of as.overrides) overrides.set(key, vis);
  overrides.set(item.path, "private");
  return { rules: as.rules, overrides };
}

export function trashCovers(sql) {
  sql.exec(SCHEMA);
  const baseOf = (token) => first(sql.exec("SELECT base FROM ws_access WHERE token = ? AND kind = 'folder'", token));
  /** Whether `cover` no longer stands and its folder is not the team's either. `rules`: the member folder rules held now. */
  const gone = (cover, rules) => {
    if (cover.token === "") return true;
    // The two kinds of token are looked up apart, each by its own index.
    const row = first(sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'folder' AND note_id = ? ORDER BY at DESC LIMIT 1", cover.token)) ??
      first(sql.exec("SELECT path FROM ws_rows WHERE id = ? AND gone = 0 AND kind = 'folder' AND note_id IS NULL", cover.token));
    if (row === null) return true;
    const held = Number(cover.held);
    if (row.path === cover.path) return held === RECORD ? baseOf(cover.token) === null : held === RULE && !rules.some((rule) => rule.prefix === cover.path);
    if (held === NONE || baseOf(cover.token)?.base !== "team") return true;
    // A folder in the trash itself is named by its trash path or, until the rules are rendered again, by its old one.
    const names = row.path.startsWith(`${TRASH_ROOT}/`) ? [row.path, row.path.split("/").slice(3).join("/")] : [row.path];
    const said = rules.filter((rule) => names.includes(rule.prefix));
    return said.length === 0 || said.some((rule) => rule.vis !== "team");
  };
  /** Whether a rule for a folder below `cover`, on the way to `name` or at it, shows it to more people than the cover's own. */
  const openedBetween = (cover, name, rules) => {
    const was = rules.find((rule) => rule.prefix === cover.path)?.vis ?? "private";
    return rules.some((rule) => rule.prefix !== cover.path && under(rule.prefix, cover.path) && under(name, rule.prefix) &&
      rule.vis !== "private" && rule.vis !== was);
  };
  return {
    put(trash, { token, path, held }) {
      sql.exec("INSERT OR REPLACE INTO ws_trash_covers (trash, token, path, held) VALUES (?, ?, ?, ?)", trash, token, path, held);
    },
    /** Whether `path`, in the stamp folder `folder`, is private because what covered it, or something in it, no longer stands or was never recorded. */
    lost(folder, path, rules) {
      // Two things trashed in one instant share a stamp folder, so each has its own record.
      const covers = all(sql.exec("SELECT trash, token, path, held FROM ws_trash_covers WHERE trash >= ? AND trash < ?", `${folder}/`, `${folder}0`))
        .filter((cover) => under(path, cover.trash) || under(cover.trash, path));
      const name = path.slice(folder.length + 1);
      return covers.length === 0 || covers.some((cover) => gone(cover, rules) || openedBetween(cover, name, rules));
    },
    /** Whether the row at `path`, in the trash, has an access record of its own. With no access set held, the rule that names it is all there is. */
    ownSetting(path) {
      if (first(sql.exec("SELECT 1 AS held FROM ws_meta WHERE name = 'access:set'")) === null) return true;
      const row = first(sql.exec("SELECT id, note_id, kind FROM ws_rows WHERE gone = 0 AND path = ? LIMIT 1", path));
      return row !== null && first(sql.exec("SELECT 1 AS held FROM ws_access WHERE token = ? AND kind = ?", row.note_id ?? row.id, row.kind)) !== null;
    },
    /** After a push's access set: a cover whose setting is gone is not taken up again by a setting made later. */
    settle() {
      // full-scan-ok: one row a thing in the trash, once a push
      sql.exec("UPDATE ws_trash_covers SET held = 2 WHERE held = 1 AND EXISTS (SELECT 1 FROM ws_access a WHERE a.token = ws_trash_covers.token AND a.kind = 'folder')");
      // full-scan-ok: one row a thing in the trash, once a push
      sql.exec("UPDATE ws_trash_covers SET token = '' WHERE held = 2 AND token <> '' AND NOT EXISTS (SELECT 1 FROM ws_access a WHERE a.token = ws_trash_covers.token AND a.kind = 'folder')");
    },
    /** Forgets the covers in the stamp folder `folder`: what it held was brought back, or erased for good. */
    drop(folder) {
      sql.exec("DELETE FROM ws_trash_covers WHERE trash >= ? AND trash < ?", `${folder}/`, `${folder}0`);
    },
  };
}

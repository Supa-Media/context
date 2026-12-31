/**
 * The Trash page's list, answered by the workspace object from its own rows (`ws.trash.list`), the only list there is.
 *
 * A trash is a stamp folder under `.context/trash` (`trashStamp` in `treeOps.js`): one folder per thing moved to the
 * trash, and the stamp is when. What it holds is read from its live files alone: the one file, or the deepest folder
 * holding every file in it (Convex's `fromRows`), unless the object's own record of the trash (`trashMovers.js`) names
 * it, as Convex's trail does; the record also says who moved it. Soonest erased first, oldest stamp first, and `LIST_MAX_ITEMS` at most with `more` past them.
 *
 * What the list does not do, against Convex: it names nobody (`byName`), since a person's name is Convex's to read,
 * and a trash made before the object kept records is read from its files alone (a trashed folder holding one note
 * is named by that note, and an empty one is not listed) and says nobody moved it.
 *
 * `judge` is the caller's (`serve.js` `judgeFor`): `clearance` and `parsed` (the rules as `canSee` takes them), or
 * `served: false` where nothing may be judged. Each item's path is judged with the rules as they stood when it was
 * trashed (`rulesAsTrashed`), so a private note moved to the trash is still private there.
 */

import { canSee, overrideFor, PrivacyOverrides } from "../privacy/engine.js";
import { TRASH_ROOT } from "./treeOps.js";
import { closedAt, trashCovers } from "./trashCovers.js";
import { trashMovers } from "./trashMovers.js";
import { ownNamesOnly } from "./trashOwnName.js";

export const TRASH_KEEP_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
export const TRASH_KEEP_MS = TRASH_KEEP_DAYS * DAY;
/** Things one Trash page lists: soonest erased first, and `more` past it (`trash.ts` `LIST_MAX`). */
export const LIST_MAX_ITEMS = 200;
/** Stamp folders one list reads: far more than a person trashes in 30 days, and a bound on the read (`STAMP_SCAN`). */
const STAMP_SCAN = 1_000;

/** `2026-10-17T04-06-24-327Z`, or with a `-2` ... suffix: what `trashStamp` writes (`treeOps.js`), and when. */
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+)?$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** When a stamp made at `name` was moved to the trash, in epoch ms, or null for a name that is no stamp. */
export function stampTimeOf(name) {
  const match = STAMP.exec(name);
  if (match === null) return null;
  const [y, mo, d, h, mi, s, ms] = match.slice(1, 8).map(Number);
  const at = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  return Number.isFinite(at) ? at : null;
}

/**
 * The live stamp folders of the trash, oldest first. A folder whose name is not a stamp is left alone, and so is
 * anything nested under a stamp folder.
 */
function stampFoldersOf(sql) {
  const prefix = `${TRASH_ROOT}/`;
  const rows = all(
    sql.exec(
      "SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'folder' AND path >= ? AND path < ? AND instr(substr(path, ?), '/') = 0 ORDER BY path LIMIT ?",
      prefix,
      `${TRASH_ROOT}0`,
      prefix.length + 1,
      STAMP_SCAN,
    ),
  );
  const folders = [];
  for (const row of rows) {
    const at = stampTimeOf(row.path.slice(prefix.length));
    if (at !== null) folders.push({ folder: row.path, at });
  }
  return folders.sort((a, b) => a.at - b.at || a.folder.localeCompare(b.folder));
}

/**
 * The oldest stamp folder past its 30 days (`TRASH_KEEP_MS`) at `now`, or null when none is due (`ws.trash.due`): what the daily
 * emptying erases next, read from the object's own rows (Convex keeps
 * no copy of them, SUPA-93). It names a folder and nothing in it, as `ws.write.erase` takes one: no
 * privacy is judged, and the caller is the control plane's door.
 */
export function dueStampFolder(sql, now) {
  return stampFoldersOf(sql).find((stamp) => stamp.at + TRASH_KEEP_MS <= now)?.folder ?? null;
}

/**
 * The object's answer to `ws.trash.list` (the Trash page, or with `path` where that one note went, judged by `judge()`)
 * or `ws.trash.due` (the stamp folder the daily emptying erases next, a name only), once `serve.js` checked the home.
 */
export function trashAsk(op, sql, judge, path = null) {
  if (op === "ws.trash.due") return { served: true, folder: dueStampFolder(sql, Date.now()) };
  return typeof path === "string" ? trashedPlace(sql, judge(), path) : trashListPage(sql, judge());
}

/** The live row at `path`, or null. */
function liveRowAt(sql, path) {
  return all(sql.exec("SELECT path, kind FROM ws_rows WHERE gone = 0 AND path = ? LIMIT 1", path))[0] ?? null;
}

/** The live file paths under one stamp folder (not the folder itself), in path order. */
function liveFilesUnder(sql, folder) {
  return all(sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'file' AND path >= ? AND path < ? ORDER BY path", `${folder}/`, `${folder}0`)).map(
    (row) => row.path,
  );
}

/**
 * What one stamp folder holds, from its live files (`fromRows` in `lib/trash/bin.ts`): the one file, or the deepest
 * folder holding every file in it. `null` when it holds no file, or nothing above the stamp folder itself.
 */
export function trashedItemOf(folder, files) {
  if (files.length === 0) return null;
  if (files.length === 1) return { trash: files[0], path: files[0].slice(folder.length + 1), kind: "file" };
  const parts = files.map((path) => path.split("/"));
  let shared = 0;
  while (parts.every((segments) => segments.length - 1 > shared && segments[shared] === parts[0][shared])) shared += 1;
  const trash = parts[0].slice(0, shared).join("/");
  if (trash.length <= folder.length) return null;
  return { trash, path: trash.slice(folder.length + 1), kind: "folder" };
}

/**
 * The rules as they stood for what a stamp folder holds, before it was trashed: each rule under the stamp folder is put back at its own name, over whatever holds that name
 * now. Nothing under the folder means the rules come back as they are. `live` is `{rules, overrides}`.
 */
export function rulesAsTrashed(live, folder) {
  const under = `${folder}/`;
  const restored = (path) => (path.startsWith(under) ? path.slice(under.length) : null);
  const moved = [];
  for (const rule of live.rules) {
    const path = restored(rule.prefix);
    if (path !== null && path !== "") moved.push({ prefix: path, vis: rule.vis });
  }
  const movedOverrides = new Map();
  for (const [key, vis] of live.overrides) {
    const path = restored(key);
    if (path !== null && path !== "") movedOverrides.set(path, vis);
  }
  if (moved.length === 0 && movedOverrides.size === 0) return live;
  const shadowed = new Set(moved.map((rule) => rule.prefix));
  const rules = [...live.rules.filter((rule) => !shadowed.has(rule.prefix)), ...moved];
  const overrides = new PrivacyOverrides();
  for (const [key, vis] of live.overrides) if (!movedOverrides.has(key)) overrides.set(key, vis);
  for (const [key, vis] of movedOverrides) overrides.set(key, vis);
  return { rules, overrides };
}

/**
 * `rulesAsTrashed` for `item` (`{trash, path, kind}`) in the stamp folder `folder`, private where it has no setting of
 * its own and the folder it was read by no longer stands (`trashCovers.js`): `{as, lost}`. A rule another row left at its
 * old name is not its (`trashOwnName.js`).
 */
export function rulesOfTrashed(sql, live, folder, item) {
  const as = rulesAsTrashed(ownNamesOnly(sql, live, item.path, (path) => `${folder}/${path}`), folder);
  const covers = trashCovers(sql);
  if (!covers.lost(folder, item.trash, live.rules)) return { as, lost: false };
  const named = item.kind === "file" ? overrideFor(as.overrides, item.path) !== undefined : as.rules.some((rule) => rule.prefix === item.path);
  if (named && covers.ownSetting(item.trash)) return { as, lost: false };
  return { as: closedAt(as, item), lost: true };
}

/**
 * What was trashed into `stamp`, with who moved it: what the trash itself recorded, the note or folder that was moved,
 * when it is still there. A trash with no record (one made before records, or by the control plane) is read from its files.
 */
function itemIn(sql, stamp, record, files) {
  const held = typeof record?.trash === "string" && record.trash.startsWith(`${stamp.folder}/`) ? liveRowAt(sql, record.trash) : null;
  return held !== null && (held.kind === "file" || held.kind === "folder")
    ? { trash: held.path, path: held.path.slice(stamp.folder.length + 1), kind: held.kind }
    : trashedItemOf(stamp.folder, files);
}

/**
 * Where the note once at `path` went, for the caller `judge` describes: `{served: true, place}`, with `place` its newest
 * trash `{trash, at, eraseAt, by, key}` (`key` is where its text is) or null. Null alike for a note never trashed, one
 * live at that name now, and one this caller may not see: judged at its own name, by the rules the list judges by.
 */
export function trashedPlace(sql, judge, path) {
  if (judge.clearance === null || judge.parsed === null) return { served: false };
  const nowhere = { served: true, place: null };
  if (liveRowAt(sql, path) !== null) return nowhere;
  const prefix = `${TRASH_ROOT}/`;
  // One ask, newest first, however many stamps the trash holds. A few, as a folder there that is no stamp is passed over.
  const held = all(
    sql.exec(
      "SELECT s.path AS folder, f.storage_key FROM ws_rows s JOIN ws_rows f ON f.path = s.path || '/' || ? WHERE s.gone = 0 AND s.kind = 'folder' AND s.path >= ? AND s.path < ? AND instr(substr(s.path, ?), '/') = 0 AND f.gone = 0 AND f.kind = 'file' ORDER BY s.path DESC LIMIT 20",
      path,
      prefix,
      `${TRASH_ROOT}0`,
      prefix.length + 1,
    ),
  );
  for (const row of held) {
    const stamp = { folder: row.folder, at: stampTimeOf(row.folder.slice(prefix.length)) };
    if (stamp.at === null) continue;
    const trash = `${stamp.folder}/${path}`;
    const record = trashMovers(sql).get([stamp.folder]).get(stamp.folder);
    const item = itemIn(sql, stamp, record, liveFilesUnder(sql, stamp.folder)) ?? { trash, path, kind: "file" };
    const { as: rules } = rulesOfTrashed(sql, judge.parsed, stamp.folder, item);
    if (!canSee(path, judge.clearance.scope, rules.rules, rules.overrides, judge.clearance.names)) return nowhere;
    return { served: true, place: { trash, at: stamp.at, eraseAt: stamp.at + TRASH_KEEP_MS, by: record?.userId ?? null, key: row.storage_key ?? null } };
  }
  return nowhere;
}

/**
 * One page of the Trash list for the caller `judge` describes. Answers `{served: false}` where nothing may be judged
 * (no rules held, or no clearance); otherwise `{served: true, items, more}`, each item
 * `{trash, path, kind, at, eraseAt, by, notes}` with `by` the mover's user id or null. The caller's own check of
 * `by` and the gateway's second judgement are `trashListRoute.js`'s.
 */
export function trashListPage(sql, judge) {
  if (judge.clearance === null || judge.parsed === null) return { served: false };
  const items = [];
  let more = false;
  const stamps = stampFoldersOf(sql);
  const movers = trashMovers(sql).get(stamps.map((stamp) => stamp.folder));
  for (const stamp of stamps) {
    if (items.length >= LIST_MAX_ITEMS) {
      more = true;
      break;
    }
    const files = liveFilesUnder(sql, stamp.folder);
    const record = movers.get(stamp.folder);
    const item = itemIn(sql, stamp, record, files);
    if (item === null) continue;
    const { as: rules } = rulesOfTrashed(sql, judge.parsed, stamp.folder, item);
    const sees = (path) => canSee(path, judge.clearance.scope, rules.rules, rules.overrides, judge.clearance.names);
    if (!sees(item.path)) continue;
    const notes =
      item.kind === "file" ? 1 : files.filter((path) => path.startsWith(`${item.trash}/`) && sees(path.slice(stamp.folder.length + 1))).length;
    items.push({
      trash: item.trash,
      path: item.path,
      kind: item.kind,
      at: stamp.at,
      eraseAt: stamp.at + TRASH_KEEP_MS,
      by: record?.userId ?? null,
      notes,
    });
  }
  return { served: true, items, more };
}

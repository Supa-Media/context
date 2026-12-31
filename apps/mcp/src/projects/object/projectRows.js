/**
 * The projects table's readers (SUPA-474; `docs/decisions/app-and-console/one-projects-table.md`): every project as one
 * row of the project index (`projectIndex.js`), its columns beside its id (`projectColumns.js`), so a list of projects
 * costs a few lookups a project and opens no note.
 *
 * **Which notes are projects.** A note holding one of the workspace's own ids, wherever it sits, and every `about.md`
 * under the projects folder, with an id or not. Each has its own row, a sub-project too: its parent is the folder its
 * path is in, which nothing here copies.
 *
 * **Never an old answer.** A row is used only while it was filled at its note's etag now, in the shape kept now. Two
 * things outside the note's text can also move it: a later update can put the Timeline's next step behind it (checked
 * against `stood_at`), and its lifecycle sheet can be saved (checked against `sheet_etag`). A row that is behind is
 * read again before it is answered, at most `FILL_ROWS` a call, which is also how a workspace fills the table the first
 * time: until every row is filled the answer is null and the caller reads the notes as it did.
 *
 * **A sheet not handed over yet** says nothing: `progress` and `waiting_on` are null and `steps_known` is false. The
 * same goes for a sheet the reader may not see, and then a `next_step` and `step_due` that came from it are null too.
 *
 * **Who may see a project** is asked of `sees` for each row, on every call, and kept nowhere.
 */

import { projectIdNumber } from "../projectPaths.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { isFinished } from "../../../../../packages/projects/rules/ownedProjects.js";
import { PROJECT_COLUMNS, filledAt } from "../../../../../packages/projects/rules/projectColumns.js";
import { lifecycleCandidatesOf } from "./projectSheets.js";

/** Rows one call reads again from their notes at most: a first fill is spread over calls, never one heavy one. */
export const FILL_ROWS = 40;
/** How often a call here also takes a share of the sweep that catches a write no mark saw, and how many keys. */
const SWEEP_EVERY_MS = 10 * 60_000;
const SWEEP_SHARE = 500;
/** Ids or paths one lookup names at most. */
const LOOKUPS = 500;

const NOTE_KEY = /^notes\/(.+)\.md$/;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const noteOf = (key) => NOTE_KEY.exec(key)?.[1] ?? null;
const KEY = "COALESCE(r.storage_key, 'notes/' || r.note_id || '.md')";
const LIVE = "r.gone = 0 AND r.kind = 'file'";

const KEPT = "SELECT i.key, i.id, i.etag, i.filled, i.status, i.area, i.assignee, i.owner, i.builder, o.etag AS stored FROM ws_project_index i LEFT JOIN objects o ON o.key = i.key";
/** The rows at the named keys with their live note, the one that wins its path (`projectIndex.js` `HELD`). */
const READ = `SELECT i.*, o.etag AS stored, note.path AS path, note.at AS at, note.uploaded AS uploaded, s.at AS saved,
    (SELECT ${KEY} FROM ws_rows r WHERE r.path = note.path AND ${LIVE} ORDER BY r.at DESC LIMIT 1) AS top
  FROM json_each(?) k JOIN ws_project_index i ON i.key = k.value
  JOIN ws_rows note ON note.rowid = COALESCE(
    (SELECT r.rowid FROM ws_rows r WHERE r.storage_key = i.key AND ${LIVE} ORDER BY r.at DESC LIMIT 1),
    (SELECT r.rowid FROM ws_rows r WHERE r.note_id = substr(i.key, 7, length(i.key) - 9) AND r.storage_key IS NULL AND ${LIVE} ORDER BY r.at DESC LIMIT 1))
  LEFT JOIN objects o ON o.key = i.key
  LEFT JOIN ws_project_saves s ON s.note_id = substr(i.key, 7, length(i.key) - 9)`;

/**
 * @param {{db: object, index: any, sheets: any, root: () => string, now?: () => number}} deps
 *   `index`: the project index (`settled`, `apply`, `noted`); `sheets`: its lifecycle part; `root`: the projects folder.
 */
export function projectRows({ db, index, sheets, root, now = Date.now }) {
  /** Every `about.md` under a folder, oldest row first so the newest wins a path. */
  // In the words of `ws_rows_abouts`, which only a query that says the same can use.
  const ABOUTS = `SELECT r.path AS path, ${KEY} AS key FROM ws_rows r INDEXED BY ws_rows_abouts
    WHERE ${LIVE} AND substr(r.path, -9) = '/about.md' AND r.path > ? || '/' AND r.path < ? || '0' ORDER BY r.at`;
  let sweptAt = null;

  function settled() {
    const at = now();
    const due = sweptAt === null || at - sweptAt >= SWEEP_EVERY_MS;
    if (due) sweptAt = at;
    return index.settled(due ? SWEEP_SHARE : 0);
  }

  const kept = (keys) => all(db.exec(`${KEPT} WHERE i.key IN (SELECT value FROM json_each(?))`, JSON.stringify(keys)));
  const filled = (row) => row.stored === row.etag && (row.filled === filledAt(row.etag) || row.filled === filledAt(row.etag, false));

  /** Every `about.md` under the projects folder, or those `page` takes: a Map of its path by its key. */
  function abouts(page) {
    const byPath = new Map();
    const folder = root();
    for (const { path, key } of all(db.exec(ABOUTS, folder, folder))) if (page === null || page(path)) byPath.set(path, key);
    return new Map([...byPath].filter(([, key]) => typeof key === "string").map(([path, key]) => [key, path]));
  }

  /** The live rows at `keys` (a trashed note's is no project), each as its note is now, or null when more are behind than one call reads. */
  function current(keys) {
    const budget = { left: FILL_ROWS };
    const asked = JSON.stringify(keys);
    const live = () => all(db.exec(READ, asked)).filter((row) => isNotePath(row.path) && row.top === row.key);
    let rows = live();
    const behind = rows.filter((row) => !filled(row));
    if (!again(behind, budget)) return null;
    if (behind.length > 0) rows = live();
    let versions = sheetsOf(rows);
    const moved = rows.filter((row) => row.filled === filledAt(row.etag) && (stepPassed(row) || sheetMoved(row, versions)));
    if (!again(moved, budget)) return null;
    if (moved.length > 0) {
      rows = live();
      versions = sheetsOf(rows);
    }
    return rows.filter((row) => row.filled === filledAt(row.etag)).map((row) => ({ row, sheet: versions.get(sheetPath(row)) ?? null }));
  }

  /** Read these rows again from their notes, within what this call has left. Whether all were. */
  function again(rows, budget) {
    for (const { key } of rows) {
      if (budget.left === 0) return false;
      budget.left -= 1;
      try {
        index.apply(key);
      } catch {
        // Left for the marks' own retries, which back off.
        index.noted(key);
        return false;
      }
    }
    return true;
  }

  const sheetPath = (row) => lifecycleCandidatesOf(row.path)?.paths[0] ?? "";
  const sheetsOf = (rows) => sheets.versions([...new Set(rows.map(sheetPath))].filter((path) => path !== ""));
  const updatedAt = (row) => Math.max(Number(row.at ?? 0), Number(row.uploaded ?? 0), Number(row.saved ?? 0), Number(row.stood_at ?? 0));
  /** Updated since its Timeline was read, past the step kept as next. */
  const stepPassed = (row) => row.step_due !== null && updatedAt(row) > Number(row.stood_at) && Number(row.step_due) <= updatedAt(row);
  /** Its sheet is another now, and what it says is here to read. */
  function sheetMoved(row, versions) {
    const sheet = versions.get(sheetPath(row)) ?? null;
    if (sheet === null) return row.sheet_etag !== "";
    return sheet.told && sheet.etag !== row.sheet_etag;
  }

  /** What a reader gets of a row. */
  function out({ row, sheet }, { own, sees }) {
    const hidden = sheet !== null && !sees(sheetPath(row));
    const known = !hidden && (sheet === null || sheet.etag === row.sheet_etag);
    const said = Object.fromEntries(PROJECT_COLUMNS.map((name) => [name, row[name] ?? null]));
    if (!known) Object.assign(said, { waiting_on: null, progress: String(said.progress ?? "").endsWith("%") ? said.progress : null });
    // A Timeline step is the page's own, so a reader of the page keeps it.
    if (hidden && row.step_from_sheet !== 0) Object.assign(said, { next_step: null, step_due: null });
    if (said.step_due !== null) said.step_due = Number(said.step_due);
    return { note: noteOf(row.key), path: row.path, id: row.id !== null && own(row.id) ? row.id : null, ...said, updated_at: updatedAt(row), steps_known: known };
  }

  /** Whether a path is a page under the projects folder. The folder is looked up once a call, not once a row. */
  const pagesUnder = (folder) => (path) => path.startsWith(`${folder}/`) && path.endsWith("/about.md");
  /** Whether a row is a project here: one of the workspace's own ids, or a page under the projects folder. */
  const isProject = (row, own, isPage) => (row.id !== null && own(row.id)) || isPage(row.path);

  function answer(keys, { open = false, area = null, ...reader }) {
    const rows = current(keys);
    if (rows === null) return null;
    const isPage = pagesUnder(root());
    return rows
      .filter(({ row }) => isProject(row, reader.own, isPage) && !(open && isFinished(row.status)) && (area === null || area(row.area)) && reader.sees(row.path))
      .map((each) => out(each, reader))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  return {
    /**
     * Every project `sees` lets the reader open, by path, or null when the table cannot answer for certain. With `page`,
     * only the pages under the projects folder whose path it takes, and no other row is read: a caller that wants the
     * top-level projects does not pay for every sub-project. With `area`, only the rows whose `area` it takes.
     *
     * With `mine` (and `page`), a row it turns down is not read: it is asked with what the first look at a row tells
     * (`{path, note, status, area, assignee, owner, builder}`). A row that is behind its note is read and answered
     * without asking, so the caller judges what it gets again.
     */
    rows({ open, page = null, area = null, mine = null, own, sees }) {
      if (!settled()) return null;
      const paths = abouts(page);
      const pages = [...paths.keys()];
      const held = page !== null ? [] : all(db.exec(`${KEPT} WHERE i.id > ''`)).filter((row) => own(row.id));
      const found = new Map([...held, ...kept(pages)].map((row) => [row.key, row]));
      // A page the index has never read, by a write no mark saw: read at the next call. One with no text has no row.
      const unread = pages.filter((key) => !found.has(key));
      if (unread.length > 0) {
        const stored = all(db.exec("SELECT key FROM objects WHERE key IN (SELECT value FROM json_each(?))", JSON.stringify(unread)));
        for (const { key } of stored) index.noted(key);
        if (stored.length > 0) return null;
      }
      // One that is behind is read before its status is believed, and judged again after (`answer`).
      const taken = (row) => mine === null || !paths.has(row.key) || mine({ path: paths.get(row.key), note: noteOf(row.key), status: row.status, area: row.area, assignee: row.assignee, owner: row.owner, builder: row.builder });
      const wanted = [...found.values()].filter((row) => !filled(row) || (!(open && isFinished(row.status)) && (area === null || area(row.area)) && taken(row)));
      return answer(wanted.map((row) => row.key), { open, area, own, sees });
    },

    /** The projects these ids or note paths name, finished ones too, or null as `rows` answers it. An id is matched by its number, under any name this workspace has had. */
    rowsFor({ ids, paths, own, sees }) {
      if (!settled()) return null;
      const numbers = new Set(ids.slice(0, LOOKUPS).map(projectIdNumber).filter((n) => n !== null));
      const keys = new Set();
      if (numbers.size > 0) for (const { key, id } of all(db.exec("SELECT key, id FROM ws_project_index WHERE id > ''"))) if (own(id) && numbers.has(projectIdNumber(id))) keys.add(key);
      const byPath = new Map();
      for (const { path, key } of all(db.exec(`SELECT r.path AS path, ${KEY} AS key FROM json_each(?) p JOIN ws_rows r ON r.path = p.value AND ${LIVE} ORDER BY r.at`, JSON.stringify(paths.slice(0, LOOKUPS))))) byPath.set(path, key);
      // Judged before it is read, so a path the reader may not see is never read.
      const asked = [...byPath].filter(([path, key]) => typeof key === "string" && isNotePath(path) && sees(path));
      const held = new Set(kept(asked.map(([, key]) => key)).filter((row) => row.id !== null && own(row.id)).map((row) => row.key));
      const isPage = pagesUnder(root());
      for (const [path, key] of asked) if (held.has(key) || isPage(path)) keys.add(key);
      return answer([...keys], { own, sees });
    },
  };
}

/**
 * A workspace's project ids, answered by its own object (`docs/decisions/app-and-console/project-ids.md`; `projects/projectPaths.js`
 * says which note holds one).
 *
 * The counter lives here, in the object's SQLite, because the object is the one place every save to the workspace
 * meets: two agents creating projects at once both ask it, and it answers them one after the other. `projectIdNext`
 * raises and reads the counter in two statements with no await between them, so no other request runs in between
 * (a Durable Object runs one request's synchronous code to its end). A counter kept anywhere a read and its write
 * are two trips apart (a bucket, KV, the gateway) would hand two creates the same number.
 *
 * A project is a note whose front matter holds an id (`isProjectId`), wherever it sits (Dev, 2026-12-07). Lookup and the
 * list read only that; the projects-folder shape (`projectPlace`) decides only which notes the backfill numbers.
 *
 * Four asks, through `ws.facts` like every facts ask (`serve.js` `answerFacts`):
 *  - `{ask: "projectIdNext", floor?}` → `{n}`: the next number, never one handed out before, and above `floor` (the
 *    highest the caller saw in use, so ids written by hand or before the counter are never handed out again).
 *  - `{ask: "projectIds", roots}` → `{projects: [{path, created, id}], last}`: every project the reader may see, oldest
 *    first, with the id its note holds (null when none), for the backfill (`projects/projectIds.js`).
 *  - `{ask: "projectIdFind", n}` → `{paths}`: the notes whose id names `n`, under any prefix, wherever they sit.
 *  - `{ask: "projectList"}` → `{projects: [{path, id, updatedAt}]}`: every note the reader may see whose front matter holds an id,
 *    wherever it sits: the Projects List's rows from outside its folder (`live/projectListRoute.js`).
 */

import { frontNoteOf, isProjectId, placeIsProject, projectIdNumber, projectPlace, projectRoots, PROJECT_ID_KEY } from "../projects/projectPaths.js";

/** Notes one id scan reads again before it answers from the facts it has (`workspaceStore/facts.js` `READ_BUDGET`). */
const SCAN_READS = 2_000;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_ids (k TEXT PRIMARY KEY, v INTEGER NOT NULL)";
const MAX_ROOTS = 8;
const PATH_LENGTH = 4096;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

function rootsOf(value) {
  if (!Array.isArray(value)) return projectRoots();
  return projectRoots(value.filter((root) => typeof root === "string" && root.length <= PATH_LENGTH).slice(0, MAX_ROOTS));
}

/**
 * @param {{sql: object, notes: Function, parsed: Function, stale: Function, read: Function}} facts
 *   `facts.js`'s own helpers over the same object.
 */
export function projectIdAsks({ sql, notes, parsed, stale, read }) {
  sql.exec(SCHEMA);

  /** The props of one live note, read again first if its text changed; null when unreadable or sealed. */
  function propertiesOf(note) {
    if (stale(note)) read(note);
    if (!parsed(note)) return null;
    const row = all(sql.exec("SELECT props FROM ws_facts WHERE key = ?", note.key))[0];
    if (typeof row?.props !== "string") return null;
    try {
      return JSON.parse(row.props)?.properties ?? null;
    } catch {
      return null;
    }
  }

  /** Every project's id-holding note: `[{path, note, properties}]`, unfiltered. */
  function projects(roots) {
    const byPath = notes();
    const folders = new Map();
    for (const path of byPath.keys()) {
      const place = projectPlace(path, roots);
      if (place === null) continue;
      if (!folders.has(place.folder)) folders.set(place.folder, { place, paths: [] });
      folders.get(place.folder).paths.push(path);
    }
    const found = [];
    for (const { place, paths } of folders.values()) {
      const path = place.kind === "note" ? paths[0] : frontNoteOf(paths);
      if (path === null) continue;
      const note = byPath.get(path);
      const properties = propertiesOf(note);
      if (properties === null || !placeIsProject(place, properties)) continue;
      found.push({ path, properties });
    }
    return found;
  }

  /**
   * Every live note whose front matter holds an id: `[{path, id, updatedAt}]`, unfiltered, wherever it sits. Notes whose text
   * changed are read again first, up to `SCAN_READS`; past it the rest answer from the facts last read.
   */
  function idHolders() {
    const byPath = notes();
    let left = SCAN_READS;
    for (const note of byPath.values()) {
      if (left === 0) break;
      if (!stale(note)) continue;
      read(note);
      left -= 1;
    }
    const byKey = new Map();
    for (const note of byPath.values()) if (typeof note.key === "string" && parsed(note)) byKey.set(note.key, note);
    const found = [];
    // Only rows whose facts name an id key at all are parsed (`"id":` in the props JSON).
    for (const row of all(sql.exec(`SELECT key, props FROM ws_facts WHERE props LIKE '%"${PROJECT_ID_KEY}":%'`))) {
      const note = byKey.get(row.key);
      if (note === undefined || typeof row.props !== "string") continue;
      let value;
      try {
        value = JSON.parse(row.props)?.properties?.[PROJECT_ID_KEY];
      } catch {
        continue;
      }
      if (isProjectId(value)) found.push({ path: note.path, id: String(value).trim(), updatedAt: finite(note.at) });
    }
    return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  function created(path) {
    const row = all(sql.exec("SELECT created, at FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY id LIMIT 1", path))[0];
    return finite(row?.created) ?? finite(row?.at);
  }

  const last = () => finite(all(sql.exec("SELECT v FROM ws_project_ids WHERE k = 'last'"))[0]?.v) ?? 0;

  return {
    projectIdNext({ floor = 0 }) {
      const least = Number.isSafeInteger(floor) && floor > 0 ? floor : 0;
      // Two statements, no await between them: atomic in the object (see the module note).
      sql.exec("INSERT INTO ws_project_ids (k, v) VALUES ('last', ?) ON CONFLICT(k) DO UPDATE SET v = max(v, ?) + 1", least + 1, least);
      return { served: true, n: last() };
    },

    projectIds({ roots }, sees) {
      const listed = [];
      for (const { path, properties } of projects(rootsOf(roots))) {
        if (!sees(path)) continue;
        const value = properties[PROJECT_ID_KEY];
        listed.push({ path, created: created(path), id: projectIdNumber(value) === null ? null : String(value).trim() });
      }
      listed.sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { served: true, projects: listed, last: last() };
    },

    projectIdFind({ n }, sees) {
      if (!Number.isSafeInteger(n) || n < 1) return { served: true, paths: [] };
      const paths = idHolders()
        .filter(({ path, id }) => sees(path) && projectIdNumber(id) === n)
        .map(({ path }) => path);
      return { served: true, paths };
    },

    projectList(_ask, sees) {
      return { served: true, projects: idHolders().filter(({ path }) => sees(path)) };
    },
  };
}

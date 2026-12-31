/**
 * A workspace's project ids, answered by its own object (`docs/decisions/app-and-console/project-ids.md`; `projects/projectPaths.js`
 * says which note holds one).
 *
 * The counter lives here, in the object's SQLite, because the object is the one place every save to the workspace
 * meets: two agents creating projects at once both ask it, and it answers them one after the other. `projectIdNext`
 * reads and raises the counter in two statements with no await between them, so no other request runs in between
 * (a Durable Object runs one request's synchronous code to its end). A counter kept anywhere a read and its write
 * are two trips apart (a bucket, KV, the gateway) would hand two creates the same number.
 *
 * A project is a note whose front matter holds an id (`isProjectId`), wherever it sits (Dev, 2026-12-07). Lookup and the
 * list read only that; the projects-folder shape (`projectPlace`) decides only which notes the backfill numbers.
 *
 * Only this workspace's own ids count: those under a label its counter has handed numbers out under, or the label the
 * gateway names now (the workspace's name in capitals), so a note holding `id: ENG-42` from somebody else's tracker is
 * no project here (Bug Basher's review of context#474). The labels are kept beside the counter, so a renamed workspace's
 * older ids still count.
 *
 * Four asks, through `ws.facts` like every facts ask (`serve.js` `answerFacts`):
 *  - `{ask: "projectIdNext", floor?, label?}` → `{n}`: the next number, never one handed out before, and above `floor`
 *    (the highest the caller saw in use, so ids written by hand or before the counter are never handed out again);
 *    `label` is kept as one of the workspace's own. With `count` too, `ns` is that many, at most `NUMBERS_ASKED`, and
 *    fewer where notes already hold too many of the numbers ahead: a folder copy's projects, in one ask.
 *  - `{ask: "projectIds", roots, label?, purpose?}` → `{projects: [{path, created, id}], last?, top?}`: every project the reader may
 *    see, oldest first, with the id its note holds (null when none), for the backfill (`projects/projectIds.js`); `top`
 *    is the highest number any own id names, anywhere and whoever may see it, so the backfill hands none out twice.
 *    A pass also gets `repeats`, `[{id, notes: [{path, created}]}]`, every number more than one note holds wherever they
 *    sit but the trash and other hidden old copies, and `off`, when Projects was last turned off here
 *    (`projectsOff.js`): which of them keeps it is the app's to say (`packages/projects/repeats.js`). A number a note the reader may not see holds too comes with no
 *    dates, or not at all when only one note is left to name. A preview looks in the projects folders alone.
 *    A list needs no counter data, and a read-only preview only `off`. A backfill needs it only when it can number a project.
 *  - `{ask: "projectIdFind", n, label?}` → `{paths}`: the notes whose own id names `n`, wherever they sit.
 *  - `{ask: "projectList", label?, index?}` → `{projects: [{path, id, updatedAt}], index}`: every note the reader may see
 *    whose front matter holds an own id, wherever it sits: the Projects List's rows from outside its folder
 *    (`live/projectListRoute.js`). `index` is the rollback switch (`projectIndexMode`, SUPA-310): `off` reads every
 *    note row as before; `shadow` (the default) does too and also asks the project index, counting and logging any
 *    difference while answering the old way; `serve` answers from the index, and the old way whenever the index cannot
 *    answer for certain. The answer's `index` is the index's health (`projectIndex.js` `health`) and which way answered.
 *    Answered from the index, each project also carries its `lifecycle` where the index can tell it for certain
 *    (`projectSheets.js` `lifecycleOf`); in shadow, `lifecycleCheck` names up to `LIFECYCLE_CHECKS` lifecycles it
 *    would have served, for the gateway to compare with the sheets as stored.
 *    `numbered` is when `projectIds` last found every project numbered, or null: the List's backfill waits on it only then.
 *    With `sheets: false` an answer from the index carries no lifecycle and none is looked for: the projects alone.
 *    With `ids` too, that answer is only the projects holding one of those ids, exactly as written; an answer the old way
 *    is still every project, and says `fallback`.
 *  - `{ask: "areaProjects", area}` → `{paths}`: the projects that serve one area, from the projects table.
 *  - `{ask: "projectSheetsHeld", folder, paths, label?, index}` → `{held}`: which sheets `projectList` tells the reader of, at which save.
 *  - `{ask: "projectIndexParity", same, paths}` → `{}`: that comparison's result, counted in the index's health.
 */

import { ReadLimit } from "../../workspaceStore/readLimit.js";
import { PROJECT_PAGE, PROJECT_BYTES, projectSize } from "../limits.js";
import { projectHealth, projectIndexMode, projectParity } from "./projectIndex.js";
import { areaKey } from "../../lists/areaKey.js";
import { lifecycleCandidatesOf } from "./projectSheets.js";
import { notePropertiesOf } from "../../workspaceStore/noteProperties.js";
import { frontNoteOf, isProjectId, placeIsProject, projectIdLabel, projectIdNumber, projectPlace, projectRoots, PROJECT_ID_KEY } from "../projectPaths.js";

import { projectsOff } from "./projectsOff.js";
import { atomicCounters } from "../../workspaceStore/atomicCounters.js";
import { underHiddenRoot } from "../../workspaceStore/treeOps.js";
const MAX_ROOTS = 8;
/** Labels kept as the workspace's own, at most; a label is the workspace's name, so there are only a few. */
const MAX_LABELS = 32;
const LABEL_KEY = "label:";
/** Numbers in a row one ask passes over at most because a note already holds them. */
const HELD_AHEAD = 32;
/** Numbers one ask gives at most (`count`). */
const NUMBERS_ASKED = 100;
/** When a look at every project last found none without a number. */
const NUMBERED_KEY = "numbered";
const PATH_LENGTH = 4096;
/** Lifecycle sheets one folder page asks about at most (`projectSheetsHeld`). */
const SHEETS_ASKED = 2_000;
/** Ids one `projectList` names at most. */
const IDS_ASKED = 500;
/** Lifecycles one shadow List open hands the gateway to check against the sheets as stored. */
export const LIFECYCLE_CHECKS = 2;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

function rootsOf(value) {
  if (!Array.isArray(value)) return projectRoots();
  return projectRoots(value.filter((root) => typeof root === "string" && root.length <= PATH_LENGTH).slice(0, MAX_ROOTS));
}

/**
 * @param {{sql: object, notes: Function, parsed: Function, stale: Function, read: Function, preview: Function}} facts
 *   `facts.js`'s own helpers over the same object; `index` its project index (`projectIndex.js`), `sheets` the
 *   index's lifecycle part (`projectSheets.js`), `table` its rows with their columns (`projectRows.js`); `root` the projects folder.
 */
export function projectIdAsks({ sql, notes, parsed, stale, read, preview, work, index = null, sheets = null, table = null, root = () => "projects", now = Date.now }) {
  const counters = atomicCounters(sql);

  const propertiesOf = notePropertiesOf({ sql, stale, parsed, read, preview });

  // Discovery and its fallback run synchronously. Reuse the same live
  // notes, including the facts that read(note) repaired in this request.
  function liveNotes() {
    work.scan();
    return notes();
  }

  /** Every project's id-holding note: `[{path, id}]`, unfiltered. */
  function projects(byPath, roots, dryRun) {
    const folders = new Map();
    for (const path of byPath.keys()) {
      const place = projectPlace(path, roots);
      if (place === null) continue;
      if (!folders.has(place.folder)) folders.set(place.folder, { place, paths: [] });
      if (folders.size > PROJECT_PAGE) throw new ReadLimit();
      folders.get(place.folder).paths.push(path);
    }
    const found = [];
    for (const { place, paths } of folders.values()) {
      const path = place.kind === "note" ? paths[0] : frontNoteOf(paths);
      if (path === null) continue;
      const note = byPath.get(path);
      const properties = propertiesOf(note, dryRun);
      if (properties === null || !placeIsProject(place, properties)) continue;
      const value = properties[PROJECT_ID_KEY];
      found.push({ path, id: projectIdNumber(value) === null ? null : String(value).trim() });
    }
    return found;
  }

  /**
   * Every live note whose front matter holds an id: `[{path, id, updatedAt}]`, unfiltered, wherever it sits. Notes whose text
   * changed are repaired first. On exhaustion keep progress and refuse the whole answer, including the ID floor.
   */
  function idHolders(byPath = liveNotes(), withKeys = false) {
    for (const note of byPath.values()) {
      if (!stale(note)) continue;
      read(note);
    }
    const byKey = new Map();
    for (const note of byPath.values()) if (typeof note.key === "string" && parsed(note)) byKey.set(note.key, note);
    const found = [];
    // Only live keys. A workspace can have many more obsolete facts than
    // current notes. Bound each allocation even for maximum-sized props.
    const keys = [...byKey.keys()];
    for (let at = 0; at < keys.length; at += 64) {
      const rows = sql.exec(`SELECT f.key, f.props FROM json_each(?) k CROSS JOIN ws_facts f
        ON f.key = k.value WHERE f.props LIKE '%"${PROJECT_ID_KEY}":%'`, JSON.stringify(keys.slice(at, at + 64)));
      for (const row of all(rows)) {
        const note = byKey.get(row.key);
        if (note === undefined || typeof row.props !== "string") continue;
        let value;
        try {
          value = JSON.parse(row.props)?.properties?.[PROJECT_ID_KEY];
        } catch {
          continue;
        }
        if (!isProjectId(value)) continue;
        if (found.length >= PROJECT_PAGE) throw new ReadLimit();
        found.push({ path: note.path, id: String(value).trim(), updatedAt: finite(note.at),
          ...(withKeys ? { key: note.key, noteId: note.noteId } : {}) });
      }
    }
    return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  function created(path) {
    const row = all(sql.exec("SELECT created, at FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY id LIMIT 1", path))[0];
    return finite(row?.created) ?? finite(row?.at);
  }

  /** Every number more than one of `holders` (`[{path, id}]`, own ids alone) names, each with the notes that hold it. */
  function repeatsOf(holders, sees) {
    const byNumber = new Map();
    for (const { path, id } of holders) {
      const n = projectIdNumber(id);
      if (n === null) continue;
      const held = byNumber.get(n) ?? { id: null, paths: [], hidden: false };
      if (underHiddenRoot(path) || !sees(path)) held.hidden = true;
      else {
        held.id ??= id;
        held.paths.push(path);
      }
      byNumber.set(n, held);
    }
    const when = (path) => finite(all(sql.exec("SELECT created FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY id LIMIT 1", path))[0]?.created);
    return [...byNumber.values()]
      .filter(({ paths }) => paths.length > 1)
      .map(({ id, paths, hidden }) => ({ id, notes: paths.map((path) => ({ path, created: hidden ? null : when(path) })) }));
  }

  /** The label an ask names, in capitals, or null when it names none or no label an id could carry. */
  const labelOf = (value) => (typeof value === "string" ? projectIdLabel(`${value}-1`) : null);

  /** This workspace's own labels: every one its counter handed numbers out under, and `asked`. */
  function ownLabels(asked) {
    const own = new Set(all(sql.exec("SELECT k FROM ws_project_ids WHERE k LIKE 'label:%'")).map((row) => String(row.k).slice(LABEL_KEY.length)));
    const now = labelOf(asked);
    if (now !== null) own.add(now);
    return own;
  }

  /** Whether `id` is one of the workspace's own. */
  const isOwn = (own) => (id) => own.has(projectIdLabel(id));

  const numbered = () => finite(all(sql.exec("SELECT v FROM ws_project_ids WHERE k = ?", NUMBERED_KEY))[0]?.v);

  const last = () => counters.current("last");

  /**
   * Each project with its lifecycle where the index can tell it for certain (`projectSheets.js` `lifecycleOf`); the
   * rest without, so the app reads those sheets itself. An archived project is never on the List, so it carries none
   * and is not counted. `{projects, lifecycles: {told, untold}}`.
   */
  function withLifecycles(projects, sees) {
    if (sheets === null) return { projects, lifecycles: { told: 0, untold: projects.length } };
    let told = 0;
    let untold = 0;
    let bytes = PROJECT_BYTES;
    let lookups = 10_000;
    const out = projects.map((project) => {
      if (/^archive\//i.test(project.path)) return project;
      if ((lookups -= project.path.split("/").length + 1) < 0) throw new ReadLimit();
      const lifecycle = sheets.lifecycleOf(project.path, sees);
      if (lifecycle === null) {
        untold += 1;
        return project;
      }
      if ((bytes -= projectSize(lifecycle)) < 0) throw new ReadLimit();
      told += 1;
      return { ...project, lifecycle };
    });
    return { projects: out, lifecycles: { told, untold } };
  }

  /** Up to `LIFECYCLE_CHECKS` told lifecycles held in a sheet, a different few each time: `[{path, etag, text, sealed?}]`. */
  function sampleOf(projects) {
    const held = [];
    const seen = new Set();
    for (const { lifecycle } of projects) {
      if (lifecycle === undefined || lifecycle.etag === null || seen.has(lifecycle.path)) continue;
      seen.add(lifecycle.path);
      held.push(lifecycle);
    }
    if (held.length === 0) return [];
    const start = index.count("lifecycle_turn") % held.length;
    const out = [];
    for (let at = 0; at < Math.min(LIFECYCLE_CHECKS, held.length); at += 1) {
      const { path, etag, text, sealed } = held[(start + at) % held.length];
      out.push({ path, etag, text, ...(sealed === true ? { sealed: true } : {}) });
    }
    return out;
  }

  function numberedRows({ label, index: switched, sheets: wanted = true, ids = null }, sees, withKeys = false) {
    const own = isOwn(ownLabels(label));
    const only = wanted === false && Array.isArray(ids) ? ids.filter((id) => typeof id === "string").slice(0, IDS_ASKED) : null;
    const listed = (holders) => holders.filter(({ path, id }) => sees(path) && own(id));
    const mode = index === null ? "off" : projectIndexMode(switched);
    if (mode === "off") return { served: true, numbered: numbered(), projects: listed(idHolders(undefined, withKeys)) };
    if (mode === "serve") {
      const indexed = index.holders(only, withKeys);
      if (indexed !== null && wanted === false) return { served: true, numbered: numbered(), projects: listed(indexed), index: { answered: "index" } };
      if (indexed !== null) {
        const { projects, lifecycles } = withLifecycles(listed(indexed), sees);
        return { served: true, numbered: numbered(), projects, index: { ...projectHealth(index), lifecycles, answered: "index" } };
      }
      return { served: true, numbered: numbered(), projects: listed(idHolders(undefined, withKeys)), index: { ...projectHealth(index), answered: "fallback" } };
    }
    const projects = listed(idHolders(undefined, withKeys));
    const indexed = index.holders();
    if (indexed !== null) {
      const shadow = listed(indexed);
      const key = ({ path, id, updatedAt }) => `${path}\u0000${id}\u0000${updatedAt}`;
      const old = new Set(projects.map(key));
      const fresh = new Set(shadow.map(key));
      const missing = projects.filter((row) => !fresh.has(key(row))).map(({ path }) => path).slice(0, 20);
      const extra = shadow.filter((row) => !old.has(key(row))).map(({ path }) => path).slice(0, 20);
      projectParity(index, missing.length === 0 && extra.length === 0, { listed: projects.length, indexed: shadow.length, missing, extra });
    }
    // The lifecycles the index would serve: counted, and a few handed to the gateway to check against the sheets as
    // stored (`lifecycleCheck`), never returned as the answer's own.
    let lifecycles;
    let lifecycleCheck = [];
    if (wanted && indexed !== null) {
      const told = withLifecycles(listed(indexed), sees);
      lifecycles = told.lifecycles;
      lifecycleCheck = sampleOf(told.projects);
    }
    return {
      served: true,
      numbered: numbered(),
      projects,
      index: { ...projectHealth(index), ...(lifecycles === undefined ? {} : { lifecycles }), answered: indexed === null ? "old, index not ready" : "old, compared" },
      ...(lifecycleCheck.length > 0 ? { lifecycleCheck } : {}),
    };
  }

  return {
    /**
     * The projects table's rows the reader may see, for code in this object (`projectRows.js`): `open` leaves the
     * finished ones out, `page` keeps only the pages under the projects folder whose path it takes, and `mine` turns
     * rows down before they are read. Null when the table cannot answer for certain, and the caller reads the notes instead.
     */
    projectRows({ open = true, page = null, area = null, mine = null, label } = {}, sees) {
      return table === null ? null : table.rows({ open, page, area, mine, own: isOwn(ownLabels(label)), sees });
    },

    /**
     * `{ask: "areaProjects", area}` → `{paths}`: every project the reader may see whose page's `area:` could be this folder
     * or one inside it, finished ones too, from the projects table. A list is kept joined there and its first item is the
     * area, so a name with a comma may come too: the caller reads the lines themselves (`orient/areaProjects.js`). Not
     * served when the table cannot answer for certain.
     */
    areaProjects({ area } = {}, sees) {
      const asked = typeof area === "string" && area.length <= PATH_LENGTH ? areaKey(area) : "";
      if (asked === "") return { served: false };
      const under = (said) => said === asked || said.startsWith(`${asked}/`) || said.startsWith(`${asked},`);
      const rows = this.projectRows({ open: false, area: (said) => under(areaKey(said)) }, sees);
      return rows === null ? { served: false } : { served: true, paths: rows.map((row) => row.path) };
    },

    /** The rows of the projects `ids` or `paths` name, finished ones too; null as `projectRows` is. */
    projectRowsFor({ ids = [], paths = [], label } = {}, sees) {
      return table === null ? null : table.rowsFor({ ids, paths, own: isOwn(ownLabels(label)), sees });
    },

    /** One comparison of the table with the notes, counted in the index's health (`projectRowsCheck.js`). */
    projectTableParity: (same, detail) => (index === null ? undefined : projectParity(index, same, detail, "table")),

    projectIdNext({ floor = 0, label, count }) {
      const least = Number.isSafeInteger(floor) && floor > 0 ? floor : 0;
      const own = labelOf(label);
      const kept = all(sql.exec("SELECT count(*) AS c FROM ws_project_ids WHERE k LIKE 'label:%'"))[0]?.c ?? 0;
      if (own !== null && kept < MAX_LABELS) sql.exec("INSERT OR IGNORE INTO ws_project_ids (k, v) VALUES (?, 1)", LABEL_KEY + own);
      // A note can hold a number never handed out here: typed by hand while Projects was off. Such a number is taken, so it
      // is passed over. Past `HELD_AHEAD` in a row no number is given this time; the counter keeps the ground it covered.
      const first = Math.max(counters.current("last"), least) + 1;
      const labels = [...ownLabels(label)];
      const wanted = Number.isSafeInteger(count) && count > 0 ? Math.min(count, NUMBERS_ASKED) : 1;
      const ahead = Array.from({ length: HELD_AHEAD + wanted - 1 }, (_, i) => first + i);
      const freeOf = (numbers) => {
        const held = index === null ? new Set() : index.heldIds(numbers.flatMap((n) => labels.map((name) => `${name}-${n}`)));
        return numbers.filter((n) => !labels.some((name) => held.has(`${name}-${n}`)));
      };
      // The next numbers are nearly always free, so the rest are looked up only when one isn't.
      let free = freeOf(ahead.slice(0, wanted));
      if (free.length < wanted) free = [...free, ...freeOf(ahead.slice(wanted))].slice(0, wanted);
      // Short of what was asked, the ground covered is every number looked at.
      counters.next("last", (free.length === wanted ? free.at(-1) : ahead.at(-1)) - 1);
      return { served: true, n: free[0] ?? null, ...(count === undefined ? {} : { ns: free }) };
    },

    projectIds({ roots, label, purpose }, sees) {
      const listed = [];
      const dryRun = purpose === "preview";
      const byPath = liveNotes();
      const found = projects(byPath, rootsOf(roots), dryRun);
      // Judged over every project, whoever asks: the time alone is kept, and `projectList` says it.
      if (!dryRun && purpose !== "list" && found.every(({ id }) => id !== null)) {
        sql.exec("INSERT INTO ws_project_ids (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", NUMBERED_KEY, now());
      }
      for (const { path, id } of found) {
        if (!sees(path)) continue;
        listed.push({ path, created: created(path), id });
      }
      listed.sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (purpose === "list") return { served: true, projects: listed };
      const off = projectsOff(sql).last();
      // The workspace's labels are looked up only where a number is there twice, whoever's it is.
      const numbers = found.map(({ id }) => projectIdNumber(id)).filter((n) => n !== null);
      const twice = new Set(numbers).size < numbers.length;
      const own = isOwn(twice ? ownLabels(label) : new Set());
      const inFolders = twice ? repeatsOf(found.filter(({ id }) => own(id)), sees) : [];
      const result = { served: true, projects: listed, ...(inFolders.length > 0 ? { repeats: inFolders } : {}), ...(off === null ? {} : { off }) };
      // Nothing to number, and no sign of a repeat: the notes elsewhere are not looked at.
      const settled = !listed.some(row => row.id === null) && inFolders.length === 0 && off === null;
      if (dryRun || (purpose === "backfill" && settled)) return result;
      // Count hidden IDs and IDs outside the project folders too. Never send their paths.
      const ours = twice ? own : isOwn(ownLabels(label));
      const holders = (index?.holders() ?? idHolders(byPath)).filter(({ id }) => ours(id));
      const top = holders.reduce((high, { id }) => Math.max(high, projectIdNumber(id) ?? 0), 0);
      return { ...result, repeats: repeatsOf(holders, sees), last: last(), top };
    },

    projectIdFind({ n, label }, sees) {
      if (!Number.isSafeInteger(n) || n < 1) return { served: true, paths: [] };
      const own = isOwn(ownLabels(label));
      // From the index, or the old way while it can't answer for certain, as `projectList` serves it.
      const paths = (index?.holders() ?? idHolders())
        .filter(({ path, id }) => sees(path) && own(id) && projectIdNumber(id) === n)
        .map(({ path }) => path);
      return { served: true, paths };
    },

    /**
     * Whether Projects is in use here (`appUsed`, `apps/objectFacts.js`): a number was ever handed out, or a project sits in
     * a projects folder, an archived one included. A note whose properties can't be told is taken for one. An id typed by
     * hand elsewhere, where no number was ever handed out, is not looked for.
     */
    used() {
      if (last() > 0) return true;
      const roots = rootsOf([root()]);
      for (const [path, note] of liveNotes()) {
        const place = projectPlace(path, roots);
        if (place === null) continue;
        const properties = place.kind === "folder" ? {} : propertiesOf(note, true);
        if (properties === null || placeIsProject(place, properties)) return true;
      }
      return false;
    },

    // Object keys are private to the synchronous projection below.
    projectList: (fields, sees) => numberedRows(fields, sees),
    // What Projects' declared workspace indexes list by (`workspaceIndex.js`).
    lists: { numbered: numberedRows, include: { lifecycle: withLifecycles } },

    /**
     * `{ask: "projectSheetsHeld", folder, paths, label?, index}` → `{held: [{path, etag}]}`: of these lifecycle sheets, those `projectList`
     * tells the reader of, each at its newest save (`etag`, as that answer names it, so a reader whose answer is from before
     * that save knows). Only the projects folder's own listing asks, and only while the
     * index serves: nothing is held anywhere else, so every sheet is read as stored.
     */
    projectSheetsHeld({ folder, paths, label, index: switched } = {}, sees) {
      const asked = Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path.length <= PATH_LENGTH).slice(0, SHEETS_ASKED) : [];
      if (index === null || sheets === null || projectIndexMode(switched) !== "serve" || folder !== root() || asked.length === 0) return { served: true, held: [] };
      const own = isOwn(ownLabels(label));
      const holders = index.holders();
      if (holders === null) return { served: true, held: [] };
      const listed = new Set(holders.filter(({ path, id }) => own(id) && sees(path)).map(({ path }) => lifecycleCandidatesOf(path)?.paths[0]));
      const versions = sheets.versions(asked);
      return { served: true, held: asked.filter((path) => listed.has(path) && sees(path) && versions.get(path)?.told === true).map((path) => ({ path, etag: versions.get(path).etag })) };
    },

    /** `{ask: "projectIndexParity", same, missing?, extra?, differ?}`: one lifecycle check's result, counted (`projectListRoute.js`). */
    projectIndexParity({ same, paths } = {}) {
      if (index === null) return { served: true };
      const named = Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path.length <= PATH_LENGTH).slice(0, 20) : [];
      projectParity(index, same === true, { differ: named }, "lifecycle");
      return { served: true };
    },
  };
}

/**
 * The project index's lifecycle part (SUPA-310, `projects/project-metadata-index/brief.md` in @supa): each lifecycle
 * sheet as the List draws it, kept at the version it was read at, so the Projects List can name a project's lifecycle
 * without the app reading every sheet.
 *
 * A sheet's bytes live in the files bucket, which this object cannot read. Every save hands its text over (`ws.form.saved`
 * from a tool or the app, `ws.lifecycle.saved` from a check-in's sweep, `serve.js`), and `saved` keeps it here
 * with the etag the save wrote. A hand-over whose etag is not the sheet row's etag now (an older save arriving after a
 * newer one) is not kept.
 *
 * - `ws_project_sheets (path, etag, blank, sealed, steps)`: one row per sheet path, derived data like the rest of the
 *   index: dropping it loses nothing.
 *
 * **The sheet's own words, never a second reading of them.** What is kept is the sheet as CSV with the columns the List
 * never draws left out (`drawnSheet`), so the app reads it with the parser it reads the sheet with (`parseLifecycle`) and
 * the two cannot disagree on a state, an approval or a reason. A row kept in an older shape (`KEPT_VERSION`) counts as
 * behind, and the check-in's sweep hands its sheet over again (`stale`).
 *
 * **Versions, not marks.** The sheet's row in `ws_rows` carries the etag of its newest save and commits with it, in
 * this object. A kept sheet is used only while its etag is that row's etag; any other sheet (never handed over, a
 * hand-over that was lost, a save since) is *behind*, and the project's lifecycle is left out of the answer, so the app
 * reads that sheet itself as it does today. So there is no window between a sheet's save and its mark: the row is the
 * mark.
 *
 * **Which sheet governs.** As the app finds it (`apps/mobile/.../projects/lifecycle.ts` `lifecycleCandidates`,
 * `useNearestLifecycle.ts`): the project's own copy, then the `lifecycle.csv` of each folder above it, the first that
 * is there, a blank one included; under `archive/` or a `_` folder only its own. It is resolved from the rows on every read, so a nearer
 * sheet created later governs at once, without touching the project's note.
 *
 * **Visibility.** A sheet the reader may not see is never read for them: the project's lifecycle is left out, and the
 * app's own read is judged as any read is.
 */

import { reviewEvidence } from "../../../../../packages/shared/src/lifecycleGraph.cjs";
import { parseCsvRecords } from "../../../../../packages/shared/src/sheetCsv.cjs";
import { isEncryptedNote } from "../../encryption/format.js";

export const LIFECYCLE_FILE = "lifecycle.csv";
/** The notes that speak for their folder (`lists/grammar.js` `FRONT_NOTES`, which the app's List reads too). */
export const FRONT_NOTES = ["about.md", "overview.md", "index.md", "README.md"];
/** Characters one sheet keeps; past it the sheet is behind, and the app reads it. */
const KEPT_CHARS = 48_000;
/** The shape of what is kept in `steps`: raised when it changes, so every row kept before is handed over again. */
const KEPT_VERSION = 4;
/** The columns the List draws from (the app's `parseLifecycle`): never `done when`, `prompt` or `template`. */
const DRAWN = ["id", "step", "type", "owner", "builder", "waiting_on", "approvers", "fyi", "state", "by", "at", "link", "note", "due", "approved", "seat", "estimate_min", "block_reason", "depends_on", "assignee", "blocked_by", "evidence"];
/** Stale sheets one check-in's sweep is handed at most, and rows it looks at to find them. */
const STALE_PER_SWEEP = 10;
const STALE_LOOKED_AT = 200;
/** After a whole look that named this reader nothing while a sheet still waits (one they may not see), the next look. */
const LOOK_AGAIN_MS = 10 * 60_000;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_sheets (path TEXT PRIMARY KEY, etag TEXT, blank INTEGER NOT NULL DEFAULT 0, sealed INTEGER NOT NULL DEFAULT 0, steps TEXT, at INTEGER NOT NULL)";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether `path` is a lifecycle sheet: a folder's `lifecycle.csv`, or a single note's `<name>.lifecycle.csv`. */
export const isLifecyclePath = (path) => typeof path === "string" && (path === LIFECYCLE_FILE || path.endsWith(`/${LIFECYCLE_FILE}`) || path.endsWith(`.${LIFECYCLE_FILE}`));

/**
 * Where the lifecycle of the project whose id note is `notePath` is looked for, nearest first, as the app's List draws
 * that note (`projectIds.ts`: a front note stands for its folder): `{project, kind, paths}`.
 */
export function lifecycleCandidatesOf(notePath) {
  const parts = String(notePath).split("/");
  const front = FRONT_NOTES.includes(parts[parts.length - 1]);
  const project = front ? parts.slice(0, -1).join("/") : notePath;
  if (project === "") return null;
  const kind = front ? "folder" : "note";
  const own = kind === "folder" ? `${project}/${LIFECYCLE_FILE}` : `${project.replace(/\.[^./]+$/, "")}.${LIFECYCLE_FILE}`;
  const segments = project.split("/");
  if (segments[0]?.toLowerCase() === "archive" || segments.some((part) => part.startsWith("_"))) return { project, kind, paths: [own] };
  const above = [];
  for (let depth = segments.length - 1; depth >= 0; depth -= 1) above.push([...segments.slice(0, depth), LIFECYCLE_FILE].join("/"));
  return { project, kind, paths: [own, ...above] };
}

const cellOf = (value) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** A sheet as the List draws it: its rows as CSV, whole cells, only the `DRAWN` columns it has; "" when it has none. */
export function drawnSheet(text) {
  const { records, unterminated } = parseCsvRecords(String(text ?? ""));
  // Reject ambiguous input before projection can hide a malformed row.
  const head = (records[0]?.cells ?? []).map((cell) => cell.trim().toLowerCase().replace(/:[a-z]+$/, ""));
  if (unterminated || new Set(head).size !== head.length || records.some(r => r.cells.length > head.length)) return "";
  const columns = DRAWN.map((name) => [name, head.indexOf(name)]).filter(([, at]) => at >= 0);
  if (columns.length === 0) return "";
  // Only expose a failure count. Never retain the check receipt.
  if (head.includes("check_run")) columns.push(["check_failures", head.indexOf("check_run")]);
  const rows = records.slice(1).filter(({ cells }) => cells.some(value => value.trim()));
  // Keep nameless steps for the List. Diagnosis rejects those steps itself.
  // A row containing only discarded cells would silently disappear, however.
  if (rows.some(({ cells }) => !columns.some(([, at]) => cells[at]?.trim()))) return "";
  const lines = rows.map(({ cells }) => columns.map(([name, at]) => {
    const value = String(cells[at] ?? "").trim();
    if (name === "evidence") return cellOf(reviewEvidence(value));
    return name === "check_failures" ? (/\bfails (\d{1,4})\b/.exec(value)?.[1] ?? "0") : cellOf(value);
  }).join(","));
  return `${[columns.map(([name]) => name).join(","), ...lines].join("\n")}\n`;
}

/** @param {{sql: object, now?: () => number}} options */
export function projectSheets({ sql, now = Date.now }) {
  let made = false;
  /** Where the next sweep's look starts (`stale`): in memory, so a restart only starts it over. */
  let sweptTo = "";
  /**
   * Whether a sweep has anything to look at, as `lifecycleAsks.js` keeps it (2026-12-16: a sweep that read every sheet's
   * row on every check-in cost about 110k rows): set on every start of this object and when a sheet's row changes,
   * cleared by a whole look that finds none behind.
   */
  let sweepDue = true;
  let foundBehind = false;
  let handedInLook = false;
  let notBefore = 0;
  let sweepAfter = "";
  function schema() {
    if (made) return;
    sql.exec(SCHEMA);
    made = true;
  }

  /** The live row at `path` that wins it: `{etag}`, or null. */
  const rowAt = (path) => all(sql.exec("SELECT etag FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", path))[0] ?? null;

  /**
   * A sheet's save handed over: kept when its etag is the row's now (or, from a hand-over that names none, at the row's
   * etag as it reads it). `{kept}`, with `why` when not. Never throws into the hand-over.
   */
  function saved({ path, text, etag = null, sealed = false } = {}) {
    if (!isLifecyclePath(path) || typeof text !== "string") return { kept: false, why: "not_lifecycle" };
    try {
      schema();
      const row = rowAt(path);
      if (row === null) {
        sql.exec("DELETE FROM ws_project_sheets WHERE path = ?", path);
        return { kept: false, why: "gone" };
      }
      const at = typeof row.etag === "string" ? row.etag : null;
      if (at === null || (typeof etag === "string" && etag !== "" && etag !== at)) return { kept: false, why: "behind" };
      const locked = sealed === true || isEncryptedNote(text);
      const blank = !locked && text.trim() === "";
      let steps = null;
      if (!locked && !blank) {
        steps = JSON.stringify({ version: KEPT_VERSION, text: drawnSheet(text) });
        if (steps.length > KEPT_CHARS) steps = null;
      }
      sql.exec(
        "INSERT INTO ws_project_sheets (path, etag, blank, sealed, steps, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET etag = excluded.etag, blank = excluded.blank, sealed = excluded.sealed, steps = excluded.steps, at = excluded.at",
        path,
        at,
        blank ? 1 : 0,
        locked ? 1 : 0,
        steps,
        now(),
      );
      return { kept: true };
    } catch (error) {
      console.log(JSON.stringify({ event: "project_sheet_failed", error: String(error?.message ?? error).slice(0, 200) }));
      return { kept: false, why: "failed" };
    }
  }

  /**
   * The lifecycle of the project whose id note is `notePath`, for a reader who `sees`: `{path, own, etag, text}` (`text` the
   * sheet as the List draws it, null when sealed; `etag` and `text` null with no sheet anywhere), or `null` when it cannot be told for certain (a sheet behind, or one
   * the reader may not see).
   */
  function lifecycleOf(notePath, sees) {
    const found = lifecycleCandidatesOf(notePath);
    if (found === null) return null;
    schema();
    for (const [at, path] of found.paths.entries()) {
      const row = rowAt(path);
      if (row === null) continue;
      if (!sees(path)) return null;
      const kept = all(sql.exec("SELECT etag, blank, sealed, steps FROM ws_project_sheets WHERE path = ?", path))[0];
      if (kept === undefined || kept.etag !== row.etag) return null;
      // A blank sheet still governs, as it does where the app reads it.
      if (Number(kept.blank) === 1) return { path, own: at === 0, etag: kept.etag, text: "" };
      if (Number(kept.sealed) === 1) return { path, own: at === 0, etag: kept.etag, sealed: true, text: null };
      if (typeof kept.steps !== "string") return null;
      try {
        const { version, text } = JSON.parse(kept.steps);
        return version === KEPT_VERSION && typeof text === "string" ? { path, own: at === 0, etag: kept.etag, text } : null;
      } catch {
        return null;
      }
    }
    return { path: found.paths[0], own: true, etag: null, text: null };
  }

  /**
   * A project's own sheet at `path`, for its row's columns (`projectColumns.js`): `{etag, text}`. `etag` is "" where no
   * sheet is, and null where its newest save is not kept here (`text` null too), so an older one is never told.
   */
  function own(path) {
    schema();
    const row = rowAt(path);
    if (row === null) return { etag: "", text: null };
    const kept = all(sql.exec("SELECT etag, blank, sealed, steps FROM ws_project_sheets WHERE path = ?", path))[0];
    if (kept === undefined || kept.etag !== row.etag) return { etag: null, text: null };
    return readOwn(kept);
  }

  // Query pages have already read each allowed sheet version in this turn.
  // Fetch only their text and compare against those versions at the caller.
  function ownPage(paths) {
    if (!paths.length) return new Map();
    schema();
    const found = all(sql.exec(
      "SELECT path, etag, blank, sealed, steps FROM ws_project_sheets WHERE path IN (SELECT value FROM json_each(?))",
      JSON.stringify(paths),
    ));
    return new Map(found.map(row => [row.path, readOwn(row)]));
  }

  function readOwn(kept) {
    if (Number(kept.blank) === 1 || Number(kept.sealed) === 1) return { etag: kept.etag, text: null };
    try {
      const { version, text } = JSON.parse(kept.steps);
      return version === KEPT_VERSION && typeof text === "string" ? { etag: kept.etag, text } : { etag: null, text: null };
    } catch {
      return { etag: null, text: null };
    }
  }

  /** Of the sheets at `paths`, each one's etag now, and whether that save is kept here: a Map by path, none where no sheet is. */
  function versions(paths) {
    schema();
    const found = new Map();
    for (const row of all(
      sql.exec(
        "SELECT r.path AS path, r.etag AS etag, r.size AS bytes, s.etag AS kept, substr(s.steps, 1, 32) AS steps, s.blank AS blank, s.sealed AS sealed FROM json_each(?) p JOIN ws_rows r ON r.path = p.value AND r.gone = 0 AND r.kind = 'file' LEFT JOIN ws_project_sheets s ON s.path = r.path ORDER BY r.at",
        JSON.stringify(paths),
      ),
    )) {
      const told = row.kept === row.etag && (Number(row.blank) === 1 || Number(row.sealed) === 1 || String(row.steps ?? "").startsWith(`{"version":${KEPT_VERSION},`));
      found.set(row.path, { etag: row.etag, told, ...(row.bytes > 512 * 1024 ? { oversized: true } : {}) });
    }
    return found;
  }

  /**
   * Sheets the reader `sees` that are behind (never handed over, saved since, or kept in an older shape), a few at a time
   * and further along each time, so one that cannot be read never holds up the rest. Reads nothing unless something
   * flagged a sweep (`treeChanged`). Never throws into the check-in.
   */
  function stale(sees = () => true, limit = STALE_PER_SWEEP) {
    if (!sweepDue || now() < notBefore) return [];
    try {
      schema();
      if (sweptTo === "") foundBehind = handedInLook = false;
      const files = all(
        sql.exec(
          // Two live rows can name one path: the newest wins it, as `rowAt` reads it (a bare column beside MAX is that row's).
          `SELECT r.path FROM (
             SELECT path, etag, MAX(at) FROM ws_rows INDEXED BY ws_rows_sheets
             WHERE gone = 0 AND kind = 'file' AND lower(substr(path, -13)) = 'lifecycle.csv' AND path > ?
               AND (path = 'lifecycle.csv' OR path LIKE '%/lifecycle.csv' OR path LIKE '%.lifecycle.csv')
             GROUP BY path
           ) r LEFT JOIN ws_project_sheets s ON s.path = r.path
           WHERE r.etag IS NOT NULL
             AND (s.path IS NULL OR s.etag IS NOT r.etag OR (s.steps IS NOT NULL AND s.steps NOT LIKE ?))
           ORDER BY r.path LIMIT ?`,
          sweptTo,
          `{"version":${KEPT_VERSION},%`,
          STALE_LOOKED_AT,
        ),
      );
      if (files.length > 0) foundBehind = true;
      const out = [];
      for (const { path } of files) {
        if (out.length >= limit) return out;
        sweptTo = path;
        if (!sees(path)) continue;
        out.push(path);
        handedInLook = true;
      }
      // The end of the list: the next look starts over, unless this whole one found nothing to do.
      if (files.length < STALE_LOOKED_AT) {
        sweptTo = "";
        if (!foundBehind) sweepDue = false;
        else if (!handedInLook) notBefore = now() + LOOK_AGAIN_MS;
      }
      return out;
    } catch (error) {
      console.log(JSON.stringify({ event: "project_sheet_stale_failed", error: String(error?.message ?? error).slice(0, 200) }));
      return [];
    }
  }

  /** Rows changed at `paths` (null: any): a sheet among them flags the next sweep, and the look under way may have passed it. */
  function treeChanged({ paths } = {}) {
    if (paths !== null && !(Array.isArray(paths) && paths.some(isLifecyclePath))) return;
    sweepDue = foundBehind = handedInLook = true;
    notBefore = 0;
  }

  function forget() {
    schema();
    sql.exec("DELETE FROM ws_project_sheets");
    treeChanged({ paths: null });
  }

  return { saved, lifecycleOf, own, ownPage, versions, stale, treeChanged, forget };
}

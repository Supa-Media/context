/**
 * The project index's lifecycle part (SUPA-310, `projects/project-metadata-index/brief.md` in @supa): each lifecycle
 * sheet's steps, kept at the version they were read at, so the Projects List can name a project's lifecycle without the
 * app reading every sheet.
 *
 * A sheet's bytes live in the files bucket, which this object cannot read. Every save hands its text over (`ws.form.saved`
 * from a tool or the app, `ws.lifecycle.saved` from a check-in's sweep, `serve.js`), and `saved` keeps its steps here
 * with the etag the save wrote. A hand-over whose etag is not the sheet row's etag now (an older save arriving after a
 * newer one) is not kept.
 *
 * - `ws_project_sheets (path, etag, blank, sealed, steps)`: one row per sheet path, derived data like the rest of the
 *   index: dropping it loses nothing.
 *
 * **Versions, not marks.** The sheet's row in `ws_rows` carries the etag of its newest save and commits with it, in
 * this object. A kept sheet is used only while its etag is that row's etag; any other sheet (never handed over, a
 * hand-over that was lost, a save since) is *behind*, and the project's lifecycle is left out of the answer, so the app
 * reads that sheet itself as it does today. So there is no window between a sheet's save and its mark: the row is the
 * mark.
 *
 * **Which sheet governs.** As the app finds it (`apps/mobile/.../projects/lifecycle.ts` `lifecycleCandidates`,
 * `useNearestLifecycle.ts`): the project's own copy, then the `lifecycle.csv` of each folder above it, the first that
 * holds words; under `archive/` or a `_` folder only its own. It is resolved from the rows on every read, so a nearer
 * sheet created later governs at once, without touching the project's note.
 *
 * **Visibility.** A sheet the reader may not see is never read for them: the project's lifecycle is left out, and the
 * app's own read is judged as any read is.
 */

import { lifecycleSteps } from "./lifecycleAsks.js";
import { isEncryptedNote } from "../encryption/format.js";

export const LIFECYCLE_FILE = "lifecycle.csv";
/** The notes that speak for their folder (`lists/grammar.js` `FRONT_NOTES`, which the app's List reads too). */
const FRONT_NOTES = ["about.md", "overview.md", "index.md", "README.md"];
/** Bytes of steps one sheet keeps; past it the sheet is behind, and the app reads it. */
const STEPS_BYTES = 48_000;
/** Longest cell kept. */
const CELL = 300;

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

const cut = (value) => (typeof value === "string" && value.length > CELL ? `${value.slice(0, CELL - 1)}…` : value);

/** What the List needs of a sheet's steps: never its `done when`, `prompt` or template. */
export function sheetSummary(text) {
  return lifecycleSteps(text).map((step) => ({
    id: cut(step.id),
    step: cut(step.step),
    type: step.type,
    owner: cut(step.owner),
    builder: cut(step.builder),
    approvers: step.approvers.map(cut),
    approved: step.approved.map(cut),
    state: step.state,
    due: cut(step.due),
    at: cut(step.at),
    link: cut(step.link),
    waitingOn: cut(step.waitingOn),
  }));
}

/** @param {{sql: object, now?: () => number}} options */
export function projectSheets({ sql, now = Date.now }) {
  let made = false;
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
        steps = JSON.stringify(sheetSummary(text));
        if (steps.length > STEPS_BYTES) steps = null;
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
   * The lifecycle of the project whose id note is `notePath`, for a reader who `sees`: `{path, own, etag, steps}` (steps
   * null when sealed, `[]` with no sheet anywhere), or `null` when it cannot be told for certain (a sheet behind, or one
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
      if (Number(kept.blank) === 1) continue;
      if (Number(kept.sealed) === 1) return { path, own: at === 0, etag: kept.etag, sealed: true, steps: null };
      if (typeof kept.steps !== "string") return null;
      try {
        return { path, own: at === 0, etag: kept.etag, steps: JSON.parse(kept.steps) };
      } catch {
        return null;
      }
    }
    return { path: found.paths[0], own: true, etag: null, steps: [] };
  }

  /** A bounded, rotating page of sheets whose project-index hand-over is missing or outdated. */
  function stale(sees = () => true, limit = 10) {
    try {
      schema();
      const files = all(sql.exec(
      "SELECT r.path, r.etag FROM ws_rows r LEFT JOIN ws_project_sheets s ON s.path = r.path WHERE r.gone = 0 AND r.kind = 'file' AND r.etag IS NOT NULL AND (r.path = 'lifecycle.csv' OR r.path LIKE '%/lifecycle.csv' OR r.path LIKE '%.lifecycle.csv') AND (s.path IS NULL OR s.etag IS NOT r.etag) AND r.path > ? ORDER BY r.path LIMIT 200",
      sweepAfter,
      ));
      const out = [];
      for (const file of files) {
        sweepAfter = file.path;
        if (sees(file.path)) out.push(file.path);
        if (out.length >= limit) break;
      }
      if (files.length === 0 || (out.length < limit && files.length < 200)) sweepAfter = "";
      return out;
    } catch {
      // A derived index must not prevent the inbox sweep from running.
      return [];
    }
  }

  function forget() {
    schema();
    sql.exec("DELETE FROM ws_project_sheets");
  }

  return { saved, lifecycleOf, stale, forget };
}

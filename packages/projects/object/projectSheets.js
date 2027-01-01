/**
 * The project index's lifecycle part (SUPA-310, `projects/project-metadata-index/brief.md` in @supa): each lifecycle
 * sheet as the List draws it, at its newest save, so the Projects List can name a project's lifecycle
 * without the app reading every sheet.
 *
 * A sheet's text is written out from its rows in the row index of the CSV files apps declared (`workspaceStore/sheetIndex.js`,
 * SUPA-542), which every save hands it to and a check-in's sweep hands what was missed: the columns the List draws
 * (`drawnRows`), so the app reads it with the parser it reads the sheet with (`parseLifecycle`) and the two cannot disagree on
 * a state, an approval or a reason.
 *
 * **Versions, not marks.** The sheet's row in `ws_rows` carries the etag of its newest save and commits with it, in
 * this object. Rows are used only while they were read at that etag; any other sheet (never handed over, a hand-over that
 * was lost, a save since), one with a row left out, a blank or sealed one, and one of over `KEPT_CHARS` bytes is not told:
 * the project's lifecycle is left out of the answer, and whoever draws or checks it reads the file.
 *
 * **Which sheet governs.** As the app finds it (`apps/mobile/.../projects/lifecycle.ts` `lifecycleCandidates`,
 * `useNearestLifecycle.ts`): the project's own copy, then the `lifecycle.csv` of each folder above it, the first that
 * is there, a blank one included; under `archive/` or a `_` folder only its own. It is resolved from the rows on every read, so a nearer
 * sheet created later governs at once, without touching the project's note.
 *
 * **Visibility.** A sheet the reader may not see is never read for them: the project's lifecycle is left out, and the
 * app's own read is judged as any read is.
 */

import { reviewEvidence } from "../../shared/src/lifecycleGraph.cjs";
import { parseCsvRecords } from "../../shared/src/sheetCsv.cjs";
import { LIFECYCLE_FILE } from "../rules/lifecycleSteps.js";

export { LIFECYCLE_FILE };
/** The notes that speak for their folder (`lists/grammar.js` `FRONT_NOTES`, which the app's List reads too). */
export const FRONT_NOTES = ["about.md", "overview.md", "index.md", "README.md"];
/** The bytes of a sheet told from its rows; past it the app reads the file. */
const KEPT_CHARS = 48_000;
/** The columns the List draws from (the app's `parseLifecycle`): never `done when`, `prompt` or `template`. */
const DRAWN = ["id", "step", "type", "owner", "builder", "waiting_on", "approvers", "fyi", "state", "by", "at", "link", "note", "due", "approved", "seat", "estimate_min", "block_reason", "depends_on", "assignee", "blocked_by", "evidence"];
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

/** `drawnSheet` of a sheet, from its rows: each has every column of the app's that the file has. One without rows has no steps, only the two columns every sheet has. */
export function drawnRows(rows) {
  const has = rows[0]?.values ?? { id: "", step: "" };
  const columns = DRAWN.filter((name) => Object.hasOwn(has, name));
  const failures = Object.hasOwn(has, "check_run");
  const lines = rows.map(({ values }) => [...columns.map((name) => cellOf(values[name])), ...(failures ? [values.check_run || "0"] : [])].join(","));
  return `${[[...columns, ...(failures ? ["check_failures"] : [])].join(","), ...lines].join("\n")}\n`;
}

export function projectSheets({ db }) {
  /** `(noteIds, withRows) => Map`: the sheets the row index keeps whole (`sheetIndex.js` `whole`), or null before the object's part of this app starts. */
  let rowIndex = null;

  /** The live row at `path` that wins it: `{etag}`, or null. */
  const rowAt = (path) => all(db.exec("SELECT etag, note_id, size FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY at DESC LIMIT 1", path))[0] ?? null;

  /** Of live rows of sheets, by path, the ones the row index answers for: `{etag, text?}`, the text with `withText`. */
  function indexed(rows, withText = false) {
    const out = new Map();
    // One whose row doesn't say how long it is, as an older import's may not, is answered however long.
    const small = rowIndex === null ? [] : rows.filter((row) => typeof row.note_id === "string" && typeof row.etag === "string" && !(row.size > KEPT_CHARS));
    if (small.length === 0) return out;
    const whole = rowIndex(small.map((row) => row.note_id), withText);
    for (const { path, note_id: noteId, etag } of small) {
      const kept = whole.get(noteId);
      if (kept?.etag === etag) out.set(path, { etag, ...(withText ? { text: drawnRows(kept.rows) } : {}) });
    }
    return out;
  }

  /**
   * The lifecycle of the project whose id note is `notePath`, for a reader who `sees`: `{path, own, etag, text}` (`text` the
   * sheet as the List draws it; `etag` and `text` null with no sheet anywhere), or `null` when it cannot be told for certain
   * (its rows can't answer, or the reader may not see it). `read` holds what one answer has read already, by path: many
   * projects share a sheet above them.
   */
  function lifecycleOf(notePath, sees, read = new Map()) {
    const found = lifecycleCandidatesOf(notePath);
    if (found === null) return null;
    for (const [at, path] of found.paths.entries()) {
      const row = rowAt(path);
      if (row === null) continue;
      if (!sees(path)) return null;
      if (!read.has(path)) read.set(path, indexed([{ ...row, path }], true).get(path));
      const answered = read.get(path);
      return answered === undefined ? null : { path, own: at === 0, ...answered };
    }
    return { path: found.paths[0], own: true, etag: null, text: null };
  }

  /**
   * A project's own sheet at `path`, for its row's columns (`projectColumns.js`): `{etag, text}`. `etag` is "" where no
   * sheet is, and null where its rows can't answer for its newest save (`text` null too), so an older one is never told.
   */
  function own(path) {
    const row = rowAt(path);
    if (row === null) return { etag: "", text: null };
    return indexed([{ ...row, path }], true).get(path) ?? { etag: null, text: null };
  }

  // Query pages have already read each allowed sheet version in this turn.
  // Fetch only their text and compare against those versions at the caller.
  const ownPage = (paths) => (paths.length === 0 || rowIndex === null ? new Map() : indexed(liveRows(paths), true));

  /** The live rows of sheets at `paths`, the newest winning each. */
  const liveRows = (paths) => [...new Map(all(db.exec("SELECT r.path, r.etag, r.note_id, r.size FROM json_each(?) p JOIN ws_rows r ON r.path = p.value AND r.gone = 0 AND r.kind = 'file' ORDER BY r.at", JSON.stringify(paths))).map((row) => [row.path, row])).values()];

  /** Of the sheets at `paths`, each one's etag now, and whether that save is told here: a Map by path, none where no sheet is. */
  function versions(paths) {
    const rows = liveRows(paths);
    const answered = indexed(rows);
    return new Map(rows.map(({ path, etag, size }) => [path, { etag, told: answered.has(path), ...(size > 512 * 1024 ? { oversized: true } : {}) }]));
  }

  return {
    readRows(from) {
      rowIndex = from;
    },
    lifecycleOf,
    own,
    ownPage,
    versions,
  };
}

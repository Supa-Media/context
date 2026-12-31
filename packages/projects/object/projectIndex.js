/**
 * What Projects keeps in the note index (`noteIndex.js`, SUPA-310, `projects/project-metadata-index/brief.md` in @supa):
 * the project id a note's front matter holds, and each project's columns (status, owner, next step and the rest,
 * `projectColumns.js`, SUPA-474), read back by `projectRows.js`. The index applies the changes, sweeps for the ones
 * nobody marked and answers with the live notes; this file says what a project is and what its row holds.
 */

import { PROJECT_ID_KEY } from "../rules/projectPlace.js";
import { isProjectId } from "../../shared/src/workspaceIds.cjs";
import { COLUMN_TYPES, filledAt, projectColumns, stoodAt } from "../rules/projectColumns.js";
import { FRONT_NOTES, LIFECYCLE_FILE, lifecycleCandidatesOf } from "./projectSheets.js";
import { stepsAnswered } from "./stepsAnswered.js";
import { PROJECT_SAVES } from "./lifecycleAskSchema.js";

const NOTE_KEY = /^notes\/(.+)\.md$/;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The rollback switch, read on every list ask: `off` is the old path alone, `serve` answers from the index, anything else is shadow. */
export function projectIndexMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  return mode === "off" || mode === "serve" ? mode : "shadow";
}

/**
 * Projects' part of the index.
 *
 * @param {{db: object, sheets: {own: (path: string) => {etag: string | null, text: string | null}}, root: () => string}} options
 *   `sheets`: the lifecycle sheets as kept (`projectSheets.js`); `root`: the projects folder, under which an `about.md`
 *   is a project with or without an id.
 */
export function projectIndex({ db, sheets, root }) {
  let nextDue = (path) => (db.has("ws_lifecycle_asks") ? stepsAnswered({ db }).nextDue(path) : undefined);

  /** The soonest due open step the lifecycle watch keeps for the sheet at `path`, as a check-in reads it (`projectStalls.js`). */
  function openStep(path) {
    const row = nextDue(path);
    return !row ? null : { due: Number(row.due), step: typeof row.step_name === "string" ? row.step_name : null };
  }

  return {
    columns: COLUMN_TYPES,
    /** Who tells a sheet's soonest due open step (`stepsAnswered.js`): the lifecycle watch, which starts after the index. */
    readSteps(read) {
      nextDue = read;
    },
    // The last update a row's Timeline was read against counts the saves the stall watch saw.
    setup: () => db.exec(PROJECT_SAVES),
    idOf: (properties) => (isProjectId(properties[PROJECT_ID_KEY]) ? String(properties[PROJECT_ID_KEY]).trim() : null),
    holds: (path, id) => id !== null || (path.endsWith("/about.md") && path.startsWith(`${root()}/`)),
    /** The columns of the live project at `key`, from its facts and the text they were read from. */
    columnsOf({ key, note, facts, text }) {
      const said = typeof facts.props === "string" ? JSON.parse(facts.props) : null;
      // Sealed, or past what one note keeps: no reader is told its front matter (`facts.js` `props`), so none is kept.
      if (said === null) return { filled: filledAt(facts.etag, false) };
      const properties = said.properties ?? {};
      const body = text();
      const saved = all(db.exec("SELECT at FROM ws_project_saves WHERE note_id = ?", NOTE_KEY.exec(key)?.[1] ?? ""))[0]?.at;
      const beside = lifecycleCandidatesOf(note.path)?.paths[0] ?? null;
      return {
        ...projectColumns({
          properties,
          heading: said.heading ?? null,
          text: body,
          stood: stoodAt({ ...note, saved }, properties),
          sheet: beside === null ? { etag: "", text: null } : sheets.own(beside),
          open: beside === null ? null : openStep(beside),
        }),
        filled: filledAt(facts.etag),
      };
    },
  };
}

/** The notes the lifecycle sheet at `path` stands beside. */
function besideSheet(path) {
  const folder = path === LIFECYCLE_FILE ? "" : path.endsWith(`/${LIFECYCLE_FILE}`) ? path.slice(0, -LIFECYCLE_FILE.length) : null;
  return folder === null ? [`${path.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`] : FRONT_NOTES.map((name) => `${folder}${name}`);
}

/** The lifecycle sheet at `path` was read, or its open steps changed: the project beside it is read again. */
export const sheetNoted = (index) => (path) => index.notedAt(besideSheet(path));

/** The comparisons kept with the index, by kind: which notes hold an id, a project's steps, and its columns. */
const PARITY = Object.freeze({ list: "parity", lifecycle: "lifecycle_parity", table: "table_parity" });

/** The index's health with Projects' comparisons, returned with every list answer. */
export function projectHealth(index) {
  const said = (kind) => ({ same: index.counted(`${PARITY[kind]}_same`), differ: index.counted(`${PARITY[kind]}_differ`) });
  return { ...index.health(), parity: said("list"), lifecycleParity: said("lifecycle"), tableParity: said("table") };
}

/**
 * Count one shadow comparison; log what differed, never the notes' text. `kind` is `list` (which notes hold an id),
 * `lifecycle` (a project's steps, checked by the gateway against the sheet as stored, `live/projectListRoute.js`) or
 * `table` (the project columns, checked against the notes, `projectRowsCheck.js`).
 */
export function projectParity(index, same, detail, kind = "list") {
  index.count(`${PARITY[kind]}_${same ? "same" : "differ"}`);
  if (!same) console.log(JSON.stringify({ event: `project_index_${PARITY[kind]}`, ...detail }));
}

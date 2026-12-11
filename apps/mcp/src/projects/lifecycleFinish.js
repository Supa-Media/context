/**
 * Auto-done sync (Seyi, 2026-12-09 3:47 PM ET, via Grok Bot; @supa areas/operations/notes/auto-done-sync-spec.md):
 * a project whose lifecycle has no open step left shows as finished on the Projects page, on its own.
 *
 * When every step of a project's own `lifecycle.csv` is `done` or `skipped`, its front note's front matter becomes
 * `status: finished` with a `finished:` date (the day, in Eastern time). Wherever a step becomes done or skipped the
 * same rule runs: the app's Approve, Skip and Start lifecycle (`apps/mobile/.../projects/LifecycleStatus.tsx`) and
 * every sheet an agent saves through the gateway (`write` save or `rows`, `lifecycleFinishStore.js`).
 *
 *   - **Open.** `waiting`, `active`, `blocked` and `parked` are open: a parked step (context#589) is on hold, not done.
 *   - **Never archives.** The note stays where it is; a project under `archive/`, a `_` folder or the folder's shared
 *     template sheet (`projects/lifecycle.csv`) is never touched.
 *   - **Never overwrites a Done word.** A status already in the Done group (`done`, `finished`, `shipped`, …) is kept,
 *     and so is its date: a second completion writes nothing (idempotent).
 *   - **Only the two lines.** The write is `setNoteProperty`: every other byte of the note stays as it was.
 *
 * Pure, so the app imports it as it is; the gateway's read and save of the note is `lifecycleFinishStore.js`.
 */

import { parseCsvRecords } from "../../../../packages/shared/src/sheetCsv.cjs";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { KNOWN_WORDS } from "../lists/statuses.js";
import { DEFAULT_PROJECT_ROOTS, frontNoteCandidates, projectPlace } from "./projectPaths.js";

export const LIFECYCLE_FILE = "lifecycle.csv";
export const FINISHED_STATUS = "finished";

/** Status words already in the Done group, lower-cased: the gateway's known Done words and what `askUntil` reads as finished. */
export const DONE_WORDS = Object.freeze(new Set([...KNOWN_WORDS.done, "live", "merged", "closed"]));

const CLOSED = new Set(["done", "skipped"]);

/**
 * Whether a lifecycle sheet has steps and none of them is open: every row with an id and a step is `done` or
 * `skipped`. A sheet with no steps, or one the reader cannot parse, is not finished.
 */
export function lifecycleFinished(text) {
  if (typeof text !== "string") return false;
  const { records } = parseCsvRecords(text);
  if (records.length < 2) return false;
  const head = records[0].cells.map((cell) => String(cell).trim().toLowerCase().replace(/:[a-z]+$/, ""));
  const [id, step, state] = ["id", "step", "state"].map((name) => head.indexOf(name));
  if (id < 0 || step < 0 || state < 0) return false;
  const steps = records.slice(1).filter(({ cells }) => String(cells[id] ?? "").trim() !== "" && String(cells[step] ?? "").trim() !== "");
  return steps.length > 0 && steps.every(({ cells }) => CLOSED.has(String(cells[state] ?? "").trim().toLowerCase()));
}

/** Whether a status value is already in the Done group. */
export function isDoneStatus(value) {
  const words = Array.isArray(value) ? value : [value];
  return words.some((word) => typeof word === "string" && DONE_WORDS.has(word.trim().toLowerCase()));
}

/** "2026-12-09": the day `when` falls on in Eastern time, as `finished:` writes it. */
export function finishedDay(when = new Date()) {
  const [month, day, year] = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(when).split("/");
  return `${year}-${month}-${day}`;
}

/**
 * The project note with `status: finished` and `finished: <day>` written in, or null when nothing should change: its
 * status is already in the Done group, or its front matter refuses the write (`setNoteProperty` refuses rather than
 * guesses).
 */
export function finishedNoteText(text, day) {
  if (typeof text !== "string" || typeof day !== "string" || day === "") return null;
  if (isDoneStatus(noteProperties(text)?.status)) return null;
  const status = setNoteProperty(text, "status", FINISHED_STATUS);
  if ("error" in status) return null;
  const finished = setNoteProperty(status.text, "finished", day);
  return "error" in finished ? null : finished.text;
}

/**
 * The note paths that may be the project's front note for a lifecycle sheet, first that exists wins; null for a sheet
 * that is no project's own (the folder's shared template, anything under `archive/` or a `_` folder).
 */
export function projectNotesFor(sheetPath, roots = DEFAULT_PROJECT_ROOTS) {
  if (typeof sheetPath !== "string" || sheetPath.toLowerCase().startsWith("archive/")) return null;
  const slash = sheetPath.lastIndexOf("/");
  const folder = slash < 0 ? "" : sheetPath.slice(0, slash);
  const name = sheetPath.slice(slash + 1);
  if (name === LIFECYCLE_FILE) {
    if (folder === "") return null;
    const place = projectPlace(`${folder}/about.md`, roots);
    return place !== null && place.kind !== "note" ? frontNoteCandidates(folder) : null;
  }
  if (name.endsWith(`.${LIFECYCLE_FILE}`)) {
    const note = `${sheetPath.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`;
    const place = projectPlace(note, roots);
    return place !== null && place.kind === "note" ? [note] : null;
  }
  return null;
}

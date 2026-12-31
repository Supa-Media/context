/**
 * The project columns of the project index (`projectIndex.js`): what a project's page, its Timeline and its lifecycle
 * sheet say, as one row, so whoever lists projects need not open the notes (SUPA-474, `projects/one-projects-table/about.md`
 * in @supa; the columns approved by Dev2, 2026-12-26). `docs/decisions/app-and-console/one-projects-table.md`.
 *
 * With `id` and the note (the row's key), the sixteen are:
 *  - from the front matter, as written: `status`, `priority`, `due`, `look_again`, `owner`, `assignee`, `builder`,
 *    `area`, `ask`, and `title` (its `title:`, else its first heading);
 *  - `progress`: its `percent:` ("80%"), else the steps closed of its own `lifecycle.csv` ("4/7");
 *  - `next_step`, `step_due`: the earlier of the Timeline's next step after the page's last update and the soonest due
 *    open lifecycle step, the two a check-in reads (`ownedProjects.js`), the Timeline's on a tie;
 *  - `waiting_on`: who the open lifecycle steps wait on: their `waiting_on` cell, else the approvers still owed.
 *
 * Four more keep the row honest and are never shown: `filled` (the shape and the note's etag it was read at), `stood_at`
 * (the last update the Timeline was read against) and `sheet_etag` (the lifecycle sheet it was read at: "" for no sheet,
 * null when the sheet's newest save has not been handed over, so nothing of it is told), and `step_from_sheet` (whether the next step is the sheet's, so a reader who may not see the
 * sheet is not told it).
 *
 * Who may read a project is never here: every reader is judged live, so a row cannot show one to the wrong person.
 */

import { currentSteps, isFailedVerification, lifecycleSteps, waitsOn } from "./lifecycleSteps.js";
import { plainName } from "../../shared/src/plainWords.cjs";
import { PROJECT_ZONE, nextStepAfter, parseDue, projectSteps } from "./projectTimeline.js";

/** Raised when what a column holds changes, so every row filled before is read again. */
export const PROJECT_SHAPE = 1;

/** The front matter kept as written. */
export const WRITTEN = Object.freeze(["status", "priority", "due", "look_again", "owner", "assignee", "builder", "area", "ask"]);
/** Every column a reader gets, beside the id and the note. */
export const PROJECT_COLUMNS = Object.freeze(["title", ...WRITTEN, "progress", "next_step", "step_due", "waiting_on"]);
/** Every column added to the index, with its type. */
export const COLUMN_TYPES = Object.freeze([...PROJECT_COLUMNS.map((name) => [name, name === "step_due" ? "INTEGER" : "TEXT"]), ["filled", "TEXT"], ["stood_at", "INTEGER"], ["sheet_etag", "TEXT"], ["step_from_sheet", "INTEGER"]]);
/** Characters one written value keeps. */
const VALUE_CHARS = 2_000;

/** What `filled` says of a note read at `etag`: its columns are `known`, or it is sealed or too big to read. */
export const filledAt = (etag, known = true) => `${known ? "" : "closed "}${PROJECT_SHAPE}:${etag}`;

/** A front matter value as text: a list joined, null when it says nothing. */
export function written(value) {
  if (value === null || value === undefined) return null;
  const text = (Array.isArray(value) ? value.join(", ") : String(value)).trim();
  return text === "" ? null : text.slice(0, VALUE_CHARS);
}

/** When a project was last updated, as the stall watch reads it (`projectStalls.js`): the newest of a save seen, its row's times and its `updated:` line. */
export function stoodAt({ at, uploaded, saved }, properties) {
  const said = parseDue(typeof properties?.updated === "string" ? properties.updated : "", PROJECT_ZONE) ?? 0;
  return Math.max(Number(saved ?? 0), Number(uploaded ?? 0), Number(at ?? 0), said);
}

/** The `percent:` line as the app reads it (`taskProps.ts` `percentOf`), or null. */
function percentOf(properties) {
  const match = /^(\d{1,3})\s*%?(?:\s|$|\()/.exec(`${written(properties.percent) ?? ""} `);
  return match === null || Number(match[1]) > 100 ? null : `${Number(match[1])}%`;
}

const closed = (step) => step.state === "done" || step.state === "skipped" || step.state === "historical";

/** Who the open steps wait on, or null: nobody but their owner. */
function waitingOn(steps) {
  const names = new Map();
  const add = (name) => plainName(name) !== "" && names.set(plainName(name).toLowerCase(), plainName(name));
  for (const step of currentSteps(steps)) {
    const owners = (isFailedVerification(step) && step.builder ? step.builder : step.owner).split(";").map((name) => plainName(name).toLowerCase());
    const hold = plainName(step.waitingOn);
    if (hold !== "" && !owners.includes(hold.toLowerCase())) add(hold);
    else for (const { name, role } of waitsOn(step, { ownerOnlyWhenBlocked: true })) if (role === "approve") add(name);
  }
  return names.size === 0 ? null : written([...names.values()]);
}

/**
 * One project's columns.
 *
 * @param {{properties: Record<string, unknown>, heading: string | null, text: string, stood: number,
 *   sheet: {etag: string | null, text: string | null}, open: {due: number, step: string | null} | null}} read
 *   `sheet`: its own lifecycle sheet as kept (`projectSheets.js` `own`); `open`: its soonest due open lifecycle step.
 */
export function projectColumns({ properties, heading, text, stood, sheet, open }) {
  const steps = sheet.text === null ? [] : lifecycleSteps(sheet.text);
  const next = nextStepAfter(projectSteps(text), stood);
  const sooner = open !== null && (next === null || open.due < next.due) ? open : next;
  return {
    title: written(properties.title) ?? written(heading),
    ...Object.fromEntries(WRITTEN.map((name) => [name, written(properties[name])])),
    progress: percentOf(properties) ?? (steps.length === 0 ? null : `${steps.filter(closed).length}/${steps.length}`),
    next_step: sooner === null ? null : written(sooner.step),
    step_due: sooner === null ? null : sooner.due,
    waiting_on: waitingOn(steps),
    stood_at: stood,
    sheet_etag: sheet.etag,
    step_from_sheet: sooner !== null && sooner === open ? 1 : 0,
  };
}

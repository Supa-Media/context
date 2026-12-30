/**
 * When a project's planning step is finished: priority, estimate and builder are in `about.md`, and the steps after it
 * already belong to the builder. Pure. `reader` is the host's own reading of a sheet, the one its asks use:
 * `{lifecycleSteps, currentSteps, plainName}`.
 */
import { noteProperties } from "../../sdk/properties.js";
import { parseSheet } from "../../shared/src/sheetCsv.cjs";

const PLANNING = "fields";
const CODE = "code";
const CLOSED = new Set(["done", "skipped", "historical"]);

/**
 * A cell or property that says nobody has decided yet, whatever follows it: "unassigned", "none", "TBD (ask Ada)".
 * Whole words only, so a builder named Nonesuch is a builder.
 */
const PLACEHOLDER = /^(?:[-–—?]|(?:unassigned|none|nobody|tbd|tbc|to\s+be|pending|n\/a)(?![\p{L}\p{N}_]))/iu;
const isMissing = (words) => words === "" || PLACEHOLDER.test(words.replace(/^[\s([{"'*_]+/, ""));

export const wordsOf = (value) => (Array.isArray(value) ? value.join(", ") : String(value ?? "")).trim();

/** A name to compare by: capitals, hyphens, a leading "@" and a note in brackets at the end don't count. */
const nameKey = (name, plainName) => plainName(name).toLowerCase().replace(/[-\s]+/g, " ").trim();
const names = (cell, builder, plainName) =>
  cell.split(";").some((each) => nameKey(each, plainName) !== "" && nameKey(each, plainName) === nameKey(builder, plainName));

/** The first fact `about.md` lacks (`priority`, `estimate` or `builder`), or null. */
export function missingFact(properties) {
  if (!/^p[0-4]$/i.test(wordsOf(properties.priority))) return "priority";
  if (isMissing(wordsOf(properties.estimate))) return "estimate";
  if (isMissing(wordsOf(properties.builder))) return "builder";
  return null;
}

/**
 * What the sheet alone says of its planning row: `{closed: true}` when there is none or it is closed already,
 * `{reason}` when a rule holds it open, else `{row, steps, column}` with the row's own cells.
 */
export function planningRow(csv, { lifecycleSteps, currentSteps }) {
  const sheet = parseSheet(csv);
  if (sheet.tooLarge || sheet.errors.length > 0) return { reason: "sheet" };
  const column = (name) => sheet.columns.find((each) => each.name.trim().toLowerCase() === name) ?? null;
  const cell = (row, name) => String(row[column(name)?.name] ?? "").trim();
  if (column("id") === null || column("state") === null) return { closed: true };
  const rows = sheet.rows.filter((row) => cell(row, "id") === PLANNING);
  if (rows.length === 0) return { closed: true };
  if (rows.length > 1) return { reason: "sheet" };
  const steps = lifecycleSteps(csv);
  const step = steps.find((each) => each.id === PLANNING);
  if (step === undefined) return { reason: "sheet" };
  if (CLOSED.has(step.state)) return { closed: true };
  if (!["priority", "estimate", "builder"].every((fact) => new RegExp(`\\b${fact}\\b`, "i").test(step.doneWhen))) return { reason: "rule" };
  // The cell as written: the shared reader takes any word it doesn't know, "blocked (waiting on Ada)" too, for waiting.
  if (!/^(waiting|active)$/i.test(cell(rows[0], "state"))) return { reason: "state" };
  if (step.waitingOn !== "") return { reason: "waiting_on" };
  if (step.approvers.length > 0 || step.selfReview.length > 0) return { reason: "approvers" };
  if (!currentSteps(steps).includes(step)) return { reason: "not_current" };
  return { row: rows[0], steps, column };
}

/**
 * Whether the steps after planning already belong to `builder`: the code row, and each UX and QA row the builder runs
 * itself. Otherwise the next ask would go to whoever the sheet named before. Null, or the reason they don't.
 */
export function ownersProblem(steps, builder, { plainName }) {
  const code = steps.filter((step) => step.id === CODE);
  if (code.length !== 1) return "code_row";
  const theirs = (step) => names(step.owner, builder, plainName) && (step.builder === "" || names(step.builder, builder, plainName));
  if (!theirs(code[0])) return "code_owner";
  const checks = steps.filter((step) => (step.type === "verification" || /^(ux|qa)$/i.test(step.id)) && /^builder['’]s\b/i.test(step.doneWhen));
  return checks.every(theirs) ? null : "check_owner";
}

/** The planning row's new cells: `done`, by Context, now, linked to `about` after whatever its link already held. */
export function closingChange({ row, column }, about, now) {
  const at = new Date(now).toISOString();
  const was = String(row[column("link")?.name] ?? "").trim();
  return {
    update: {
      match: { [column("id").name]: row[column("id").name] },
      set: {
        [column("state").name]: "done",
        by: "Context",
        at: column("at")?.type === "date" ? at.slice(0, 10) : at,
        link: was === "" || was === about ? about : `${was}\n${about}`,
      },
    },
  };
}

/** The three facts as one value to compare. */
export const factsOf = (text) => {
  const { priority, estimate, builder } = noteProperties(text);
  return JSON.stringify([priority, estimate, builder].map(wordsOf));
};

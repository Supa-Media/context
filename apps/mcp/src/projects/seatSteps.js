/**
 * A step a seat approves (`type: subagent approval` in a project's lifecycle.csv; Seyi, 2026-12-27: "maybe each step can
 * be 'subagent approval step' and have it point to seats and not individual bots").
 *
 * The row names a position in its `seat` cell, never a bot. The bot that has the project starts a fresh subagent for that
 * seat with the write action `seat_check` (`tools/notes/seatCheck.js`), and only that check's own verdict moves the row
 * to `done`. This is the pure half: what an ordinary save may not do to such a row, and what the `check_run` cell keeps.
 *
 * This keeps a step from being marked passed by hand or by habit. It is not a security boundary: a subagent writes with
 * its bot's own login, so a bot set on forging a verdict could. Who may see or do what never rests on it.
 */
import { parseSheet } from "../sheets/csv.js";
import { isLifecyclePath } from "./lifecycleEvidence.js";

export const SEAT_STEP = "subagent approval";
/** The cell Context keeps about a step's checks: the open one's hashed ticket, the mail name it answers to, and how many have failed. */
export const RUN_COLUMN = "check_run";
/** After this many fails the seat of the project's lead decides whether to split, change or stop it. */
export const FAILS_BEFORE_LEAD = 3;

/** The column `name` names in `row` or `columns`, whatever its letter case, or undefined. */
export const columnNamed = (names, name) => names.find((each) => each.trim().toLowerCase() === name);
const raw = (row, name) => String(row?.[columnNamed(Object.keys(row ?? {}), name)] ?? "").trim();
// Only active checks need the verifier digest. Never include it in a public projection.
import { marker, reviewEvidence } from "../../../../packages/shared/src/lifecycleGraph.cjs";
export { reviewEvidence };
export const graphReview = row => raw(row, "type").toLowerCase() === "review" && /^subagent:.+/i.test(raw(row, "assignee"));
export function cellOf(row, name) {
  if (!graphReview(row)) return raw(row, name);
  if (name === "seat") return raw(row, "assignee").slice(9);
  if (name === "link") return reviewEvidence(raw(row, "evidence"));
  if (name === RUN_COLUMN) return marker.exec(raw(row, "evidence"))?.[1] ?? "";
  if (name === "done when") return raw(row, "done_when");
  return raw(row, name === "check" ? "instructions" : name);
}
export const isSeatStep = row => graphReview(row) || raw(row, "type").toLowerCase() === SEAT_STEP;
const stateOf = (row) => cellOf(row, "state").toLowerCase();

/** `ticket <hash> · for <mail name> · fails <n>` → `{ticket, to, fails}`; an empty or unreadable cell is no ticket and no fails. */
export function readRun(cell) {
  const text = String(cell ?? "");
  return { ticket: /\bticket ([0-9a-f]{64})\b/.exec(text)?.[1] ?? null, to: /\bfor ([a-z0-9][a-z0-9-]*)/.exec(text)?.[1] ?? null, fails: Number(/\bfails (\d{1,4})\b/.exec(text)?.[1] ?? 0) };
}

export const writeRun = ({ ticket = null, to = null, fails = 0 }) => [...(ticket ? [`ticket ${ticket}`] : []), ...(ticket && to ? [`for ${to}`] : []), `fails ${fails}`].join(" · ");

/**
 * The refusal for an ordinary save of a lifecycle sheet that decides a seat's step itself: moving one to `done`, or
 * changing what a passed one says was checked (a new version needs a new check), or turning one into another type, which
 * would let the next save mark it. Null when the save may stand. `skipped`, with the reason, is always open: it says no
 * check was made.
 */
export function seatStepProblem(path, previous, next) {
  if (!isLifecyclePath(path) || typeof next !== "string") return null;
  const after = parseSheet(next);
  if (after.tooLarge || after.errors.length) return null;
  const before = typeof previous === "string" ? parseSheet(previous) : null;
  const old = new Map((before?.rows ?? []).map((row) => [cellOf(row, "id"), row]));
  const refused = [];
  for (const row of after.rows) {
    const was = old.get(cellOf(row, "id"));
    if (was && isSeatStep(was) && graphReview(row) && !graphReview(was)) {
      const keep = ["seat", "link", "done when", "state"].every(name => cellOf(was, name) === cellOf(row, name));
      const previousRun = readRun(cellOf(was, RUN_COLUMN));
      const migrated = readRun(cellOf(row, RUN_COLUMN));
      if (keep && (!previousRun.ticket || stateOf(was) === "failed") && !migrated.ticket && previousRun.fails === migrated.fails &&
        cellOf(row, "check").includes(cellOf(was, "check"))) continue;
      refused.push(cellOf(row, "id"));
      continue;
    }
    if (was && graphReview(was) && graphReview(row) && cellOf(was, RUN_COLUMN) !== cellOf(row, RUN_COLUMN))
      refused.push(cellOf(row, "id"));
    const turned = was !== undefined && isSeatStep(was) && !isSeatStep(row);
    if (!turned && (!isSeatStep(row) || stateOf(row) !== "done")) continue;
    if (!turned && was && isSeatStep(was) && stateOf(was) === "done" && (graphReview(was) ? ["seat", "link", "done when", "check", "depends_on"] : ["seat", "link", "by"]).every((name) => cellOf(was, name) === cellOf(row, name))) continue;
    refused.push(cellOf(row, "id") || "(no id)");
  }
  if (refused.length === 0) return null;
  const many = refused.length > 1;
  return (
    `nothing was written: ${refused.slice(0, 5).join(", ")} ${many ? "are approved by seats" : "is approved by a seat"}, so only a check by a fresh subagent marks ${many ? "them" : "it"} done, and ${many ? "their types stay" : "its type stays"}. ` +
    'Run write { action: "seat_check", args: { op: "start", project, step, version } } and give its answer to a new subagent. ' +
    "When a person already said yes, or the step doesn't apply, set it to skipped with the reason in link."
  );
}

/**
 * What is kept as a seat's step's prompt, whatever its sheet says, or null for any other type: the asks kept of a sheet
 * hold no step type, so `runsSeatCheck` knows one by these words.
 */
export const seatStepPrompt = (type) => (type.toLowerCase() === SEAT_STEP ? "Run write action seat_check." : null);
export const runsSeatCheck = (prompt) => prompt === seatStepPrompt(SEAT_STEP);

/** What the owner of a seat's step is told in its work list (`lifecycleAsks.js` `unblockNote`): run the check, never set it done. */
export function seatStepNote({ step, stepName, ownerName, state, doneWhen }) {
  const again =
    state === "failed" ? "fix what its last check found (the verdict is in the project's mail), then start a new one: "
    : state === "active" ? "wait for its verdict if a check of it is running, else start one: "
    : "";
  return {
    waitsOn: `${ownerName} to have ${stepName} checked`,
    action: `${again}write action seat_check, op start, step ${step}, and give its answer to a new subagent`,
    doneWhen,
    blocked: state === "blocked" || state === "failed",
  };
}

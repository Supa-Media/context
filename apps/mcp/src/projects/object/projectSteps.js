/**
 * A project's dated steps, read from its `about.md` (projects/agent-mail-v2, change 10). A project note keeps its plan
 * as a `## Timeline` heading over a ```csv block with `step`, `owner` and `due` columns, the due time written in
 * Eastern Time as people write it: `2026-12-05 2:10 PM ET`, or a day alone; a time that names its own zone
 * (`2026-12-05T19:10:00Z`, `+00:00`, `UTC`) is read in that one. A due that is no date (`after review`, `Sun Dec 6`) is no dated step and is skipped, never guessed.
 *
 * Pure: the stall watch (`projectStalls.js`) hands it a note's text and the time of its last update.
 */

import { WORKSPACE_ZONE as PROJECT_ZONE, parseDue } from "../../workspaceStore/dueWords.js";

/** When each project's page was last saved here (`projectStalls.js` writes it; its row in `projectIndex.js` reads it). */
export const PROJECT_SAVES = "CREATE TABLE IF NOT EXISTS ws_project_saves (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)";
/** Open lifecycle steps by their sheet's path (`lifecycleAsks.js`), as a project's row and a check-in look them up. */
export const ASKS_BY_SHEET = "CREATE INDEX IF NOT EXISTS ws_lifecycle_asks_path ON ws_lifecycle_asks (path)";
/** A project's times are read as any due time here is (`dueWords.js`). */
export { PROJECT_ZONE, parseDue };
/** Steps one timeline is read for at most. */
const MAX_STEPS = 60;

/** One CSV line's cells, quotes honoured. */
function csvCells(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * The dated steps of a project note: `[{step, owner, due}]`, `due` an instant, in the order written. Read from the
 * first ```csv block under a `## Timeline` heading whose header names `due`; nothing when there is none.
 */
export function projectSteps(text, zone = PROJECT_ZONE) {
  const source = String(text ?? "");
  const heading = /^#{2,3}\s+Timeline\s*$/im.exec(source);
  if (heading === null) return [];
  const after = source.slice(heading.index + heading[0].length);
  const block = /^```csv[^\n]*\n([\s\S]*?)^```/m.exec(after);
  if (block === null) return [];
  // The block belongs to this heading only when no other heading comes first.
  if (/^#{1,6}\s/m.test(after.slice(0, block.index))) return [];
  const lines = block[1].split("\n").filter((line) => line.trim() !== "");
  if (lines.length < 2) return [];
  const header = csvCells(lines[0]).map((cell) => cell.toLowerCase());
  const dueAt = header.indexOf("due");
  if (dueAt === -1) return [];
  const stepAt = header.indexOf("step");
  const ownerAt = header.indexOf("owner");
  const steps = [];
  for (const line of lines.slice(1, MAX_STEPS + 1)) {
    const cells = csvCells(line);
    const due = parseDue(cells[dueAt], zone);
    if (due === null) continue;
    steps.push({ step: stepAt === -1 ? "" : (cells[stepAt] ?? ""), owner: ownerAt === -1 ? "" : (cells[ownerAt] ?? ""), due });
  }
  return steps;
}

/**
 * The project's next dated step after its last update: the earliest step due after `updatedAt`. A project is stalled
 * once that step's time has passed with no update before it (`stalledStep`).
 */
export function nextStepAfter(steps, updatedAt) {
  let next = null;
  for (const step of steps) if (step.due > updatedAt && (next === null || step.due < next.due)) next = step;
  return next;
}

/** The step a project stalled on at `nowMs`, or null: its next dated step after its last update, now past. */
export function stalledStep(steps, updatedAt, nowMs) {
  const next = nextStepAfter(steps, updatedAt);
  return next !== null && next.due <= nowMs ? next : null;
}

/** Statuses of a project nobody is working to a date: no stall alert for them. */
const RESTING = /^(done|complete|completed|shipped|live|archived|cancell?ed|paused|parked|deferred|on hold|backlog)\b/i;

/** Whether a project's `status:` says it is not being worked to its dates. */
export function isResting(status) {
  return typeof status === "string" && RESTING.test(status.trim());
}

/** The owner words of a project (`Steve Jobs (co-owner Bug Basher)` → `Steve Jobs`), or null. */
export function ownerWords(owner) {
  if (typeof owner !== "string") return null;
  const first = owner.replace(/\([^)]*\)/g, " ").split(/[,;]| and | with /i)[0].trim();
  return first === "" ? null : first;
}

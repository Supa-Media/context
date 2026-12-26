/**
 * A project's dated steps, read from its `about.md` (projects/agent-mail-v2, change 10). A project note keeps its plan
 * as a `## Timeline` heading over a ```csv block with `step`, `owner` and `due` columns, the due time written in
 * Eastern Time as people write it: `2026-12-05 2:10 PM ET`, or a day alone; a time that names its own zone
 * (`2026-12-05T19:10:00Z`, `+00:00`, `UTC`) is read in that one. A due that is no date (`after review`, `Sun Dec 6`) is no dated step and is skipped, never guessed.
 *
 * Pure: the stall watch (`projectStalls.js`) hands it a note's text and the time of its last update.
 */

/** When each project's page was last saved here (`projectStalls.js` writes it; its row in `projectIndex.js` reads it). */
export const PROJECT_SAVES = "CREATE TABLE IF NOT EXISTS ws_project_saves (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)";
/** Open lifecycle steps by their sheet's path (`lifecycleAsks.js`), as a project's row and a check-in look them up. */
export const ASKS_BY_SHEET = "CREATE INDEX IF NOT EXISTS ws_lifecycle_asks_path ON ws_lifecycle_asks (path)";
/** Where a due time that names no zone is read: the workspace's people write project times in Eastern Time. */
export const PROJECT_ZONE = "America/New_York";
/** Steps one timeline is read for at most. */
const MAX_STEPS = 60;

const DUE = /^\s*(\d{4})-(\d{2})-(\d{2})(?:([ T]+)(\d{1,2})(?::(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*([AaPp][Mm])?)?(?:\s*(?:ET|EST|EDT))?(?:\b|(?=[Zz]))/;
/** A zone named right after the time: `Z`, `UTC`, `GMT`, or an offset written against it (`+00:00`, `-0500`). */
const ZONE_AFTER = /^(?:\s*(?:Z|UTC|GMT)\b|([+-])(\d{2}):?(\d{2})(?!\d))/i;

/** One formatter a zone: making one costs far more than using it, and a check-in reads a due time for each project. */
const clocks = new Map();
function clockOf(zone) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  return clocks.get(zone);
}

/** Minutes `zone` is ahead of UTC at `ms` (negative west of Greenwich). */
function zoneOffsetMinutes(ms, zone) {
  const parts = Object.fromEntries(
    clockOf(zone)
      .formatToParts(new Date(ms))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute);
  return Math.round((asUtc - Math.floor(ms / 60000) * 60000) / 60000);
}

/** The instant a wall-clock time in `zone` names. */
function zonedInstant(year, month, day, hour, minute, zone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - zoneOffsetMinutes(guess, zone) * 60000;
  return guess - zoneOffsetMinutes(first, zone) * 60000;
}

/** Minutes ahead of UTC that the words after a time name, or null when they name no zone. */
function namedOffsetMinutes(rest, gap) {
  const found = ZONE_AFTER.exec(rest);
  if (found === null) return null;
  const [, sign, hours, minutes] = found;
  if (sign === undefined) return 0;
  // `10:00-1100` after a space is a range of times, not an offset; ISO's `T` form is never a range.
  if (sign === "-" && !gap.includes("T")) return null;
  return (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

/**
 * The instant a due time names, or null when it names no date. A day alone is due at its end (11:59 PM); a time with
 * no AM or PM is read on the 24-hour clock. A time followed by `Z`, `UTC`, `GMT` or an offset is read in that zone,
 * not in `zone`.
 */
export function parseDue(words, zone = PROJECT_ZONE) {
  const match = DUE.exec(String(words ?? ""));
  if (match === null) return null;
  const [, y, mo, d, gap, h, mi, half] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  let hour = 23;
  let minute = 59;
  if (h !== undefined) {
    hour = Number(h);
    minute = mi === undefined ? 0 : Number(mi);
    if (half !== undefined) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return null;
  }
  const offset = h === undefined ? null : namedOffsetMinutes(String(words).slice(match[0].length), gap);
  if (offset !== null) return Date.UTC(year, month - 1, day, hour, minute) - offset * 60000;
  return zonedInstant(year, month, day, hour, minute, zone);
}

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

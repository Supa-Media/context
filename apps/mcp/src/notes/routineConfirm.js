/**
 * WHETHER A CHAT'S REMINDER WILL RUN, SAID ON THE SAVE THAT WROTE IT.
 *
 * A routine in a chat's home is a note, and the control plane's scheduler is what runs it. The save's answer said only
 * that the note was written, so a chat was promised a reminder the scheduler never took (2026-12-25). The answer now
 * carries what the scheduler says: when it first runs, that it won't, or that the scheduler is still looking for it. Facts for the caller, never words to repeat.
 *
 * A save never fails for this: the note is stored, and a scheduler that can't be asked is said to be unknown.
 */

import { isHomeRoutinePath } from "../../../../packages/shared/src/routines.cjs";

/** `ms` as a person in `timeZone` reads it: "Friday, December 25, 2026 at 12:30 PM EST". */
function localTime(ms, timeZone) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(ms));
}

/** The save's `scheduled:` line for a home routine at `path`, or null for any other note. */
export async function routineScheduleLine(store, path) {
  if (!isHomeRoutinePath(path) || typeof store?.confirmRoutine !== "function") return null;
  let taken;
  try {
    taken = (await store.confirmRoutine(path, store.actor?.userId ?? null))?.taken;
  } catch {
    taken = undefined;
  }
  if (!Array.isArray(taken)) return "scheduled: unknown (the scheduler could not be asked, so this may not run)";
  const row = taken.find((entry) => entry?.path === path);
  if (row === undefined) return "scheduled: pending (the scheduler does not have this note yet and is looking again, first in 15 seconds; saving it again under another name would make two)";
  if (typeof row.nextRunAt !== "number") return "scheduled: no (as written it has no time left to run: check its at: line, its folder and whether it is paused)";
  try {
    return `scheduled: yes, next at ${localTime(row.nextRunAt, row.timeZone)}`;
  } catch {
    return `scheduled: yes, next at ${new Date(row.nextRunAt).toISOString()}`;
  }
}

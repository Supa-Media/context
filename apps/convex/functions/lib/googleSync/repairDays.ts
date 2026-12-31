/**
 * Older Gmail days a row still owes (`gmail.repairDays`, from the window repair
 * of 2026-10-19): how many one pass rebuilds, and what is left after it.
 */

/** Days one forward pass rebuilds besides today and yesterday: a pass stays a pass. */
export const REPAIR_DAYS_PER_PASS = 4;

/** What a row still owes after a finished pass rebuilt `rebuilt`; undefined when nothing is. */
export function remainingRepairDays(owed: string[] | undefined, rebuilt: string[] | undefined): string[] | undefined {
  if (owed === undefined) return undefined;
  const done = new Set(rebuilt ?? []);
  const left = owed.filter((day) => !done.has(day));
  return left.length > 0 ? left : undefined;
}

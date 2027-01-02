/**
 * How many of the workspace's routines stop when an app is turned off, for the Apps page to say before anybody does
 * (Dev2, 2026-12-31). An agent reads the same number from `orient { about: "health" }`.
 *
 * `count()` is the host's: the routines set to run that this reader may see, or null where it can't be counted.
 */
export async function stopping(count) {
  const routines = await count();
  return routines === null ? { known: false } : { known: true, routines };
}

export const stoppingSchema = () => ({ type: "object", properties: {}, additionalProperties: false });

/** The line for an agent about the app `name`, whose routines are `whose`, or null with nothing to stop. */
export const stoppingSaid = (name, whose, { known, routines }) =>
  known !== true || routines === 0 ? null : `## ${name}\n\n${routines} ${routines === 1 ? "routine runs" : "routines run"} for ${whose} here. Turning ${name} off stops ${routines === 1 ? "it" : "them"}.`;

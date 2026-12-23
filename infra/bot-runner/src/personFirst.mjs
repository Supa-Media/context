/**
 * A person first, and short runs (SUPA-309, Dec 23, 2026). Torvalds' 13:40Z run lasted 105 minutes with 18 items and
 * 20 helpers; in the next one Seyi wrote at 16:28Z and got his first answer at 16:40Z, after a separate nudge: the fast
 * path (`reliableAsks.js`) only helps when the bot is free, and mail that arrives mid-run joins the run going.
 *
 * - Every `/tmp/botrun/work` answer in a run says when a person's message is waiting on the bot (`work.mjs`
 *   `waitingOf`), and a held `work helpers` or `work wait` returns at once when one arrives.
 * - After `SHORT_RUN_MS` a run takes no new background work: bot mail stays queued in the runner (`runner.js`
 *   `#forward`), the box holds back unclaimed rows that are not a person's (`work.mjs` `heldBack`), the run finishes
 *   what it claimed and ends, and the next run starts at once without counting toward the park (`cutoff` in
 *   `leftoverCommand`). A person's message is taken at any point.
 *
 * This file is copied into the box beside `work.mjs` (`Dockerfile`), so it imports nothing.
 * The kill switch is the runner Worker's `PERSON_FIRST` variable: on unless it is "off" or "0".
 */

/** A person's handle. A bot, a routine and a project never write as one. */
export const PERSON = /^@[a-z0-9][a-z0-9-]{0,63}$/i;

/**
 * The one definition of a person's message, for a queued item and a work row alike: a line from an `@handle`, or one
 * the gateway marked as a person's own (`human`, `apps/mcp/src/botRunner/deliver.js`). The fast path (`isPersonAsk`),
 * the owed check (`work.mjs` `owedOf`), the waiting notice and the short-run cutoff all use it. A reply slot's steer
 * item is never one: the person was already answered, and the item only tells the run what to do.
 */
export function fromPerson(item) {
  // A steer (`humanReplyPlan.mjs` `steerItemOf`) carries the person's handle, but they were already answered.
  if (item?.type === "steer") return false;
  return item?.human === "1" || (typeof item?.from === "string" && PERSON.test(item.from));
}

/** From this long into a run, it takes only people's messages (and finishes what it has claimed). */
export const SHORT_RUN_MS = 15 * 60_000;

/** On unless the switch is "off" or "0": the runner Worker's PERSON_FIRST, and the box's copy of it. */
export function personFirstOn(value) {
  return value !== "off" && value !== "0";
}

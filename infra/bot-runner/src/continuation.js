/**
 * Whether an unfinished run counts toward parking the bot (`runner.js`: a fourth counted continuation parks it with
 * "the inbox still needs reconciliation after three retries").
 *
 * A clean run (its output read, exit 0, no error) that made progress (it started helpers and not all of them failed)
 * and is unfinished only because new asks arrived after its last inbox read is a busy bot, not a stuck one: its
 * continuation runs uncounted. Steve Jobs, 2026-12-18: every run verified its rows in minutes, mail kept arriving, and
 * the bot parked twice in three hours. A run with no progress still counts, so an ask that never gets taken still parks.
 */
export function countsTowardPark({ unreadable = false, exit = null, result = {}, leftover = [] } = {}) {
  if (!unreadable && stoppedWorking({ exit, result })) return false;
  if (unreadable || exit !== 0 || result?.is_error === true) return true;
  return !(progressed(result) && arrived(leftover));
}

/**
 * Whether anything is left beyond the run's own continuation marker (`leftoverCommand`): an ask that came after its
 * last inbox read. A clean run whose only leftover is its own marker left work it chose to retry, and that is not a
 * busy bot: uncounted, it started the next run at once, forever (Torvalds, 2026-12-21: an hourly routine it kept
 * releasing for retry restarted it every 3 minutes for 4.5 hours, until its $200 daily cap stopped it).
 */
const arrived = (leftover) => Array.isArray(leftover) && leftover.some((item) => item?.type !== "continuation");

/**
 * A clean run that made progress and left only work it chose to retry: when its continuations run out it rests
 * quietly until its next ask or routine, without the failure streak or the "needs reconciliation" error a stuck inbox
 * gets.
 */
export function restsQuietly({ unreadable = false, exit = null, result = {}, leftover = [] } = {}) {
  return !unreadable && exit === 0 && result?.is_error !== true && progressed(result) && !arrived(leftover);
}

const progressed = (result) => {
  const [started, , failed] = Array.isArray(result?.helpers) ? result.helpers : [];
  return Number.isSafeInteger(started) && started > 0 && Number.isSafeInteger(failed) && failed < started;
};

/**
 * A run the 2-hour stop ended (exit 124 or 137) while it was still working: it started helpers, not all of them
 * failed, and the model reported no error. That is a busy run cut off, not a failure: it neither adds to the bot's
 * failure streak nor counts toward the park. Workhorse, 2026-12-19: its orchestrator waited on its last helpers into
 * every stop, so every run read as failed and the bot parked twice in a day with 0 helpers failed.
 */
export function stoppedWorking({ exit = null, result = {} } = {}) {
  return (exit === 124 || exit === 137) && result?.is_error !== true && progressed(result);
}

/**
 * A clean run that stopped at its short-run cutoff (`personFirst.mjs`) with background work held back for the next
 * run, after making progress: that is a short run by design, so its continuation counts toward no park. A cut run with
 * no progress still counts, so a run that skips the same rows every time still rests (SUPA-309).
 */
export function cutShort({ cut = false, unreadable = false, exit = null, result = {} } = {}) {
  return cut === true && !unreadable && exit === 0 && result?.is_error !== true && progressed(result);
}

/**
 * The continuation count after a run: one more for a counted unfinished run, otherwise 0. An uncounted run starts the
 * count again, so it neither backs off the next run (`retryMs(count)`) nor brings the park closer.
 */
export function nextContinuations({ unfinished = false, pending = 0, counted = true, previous = 0 } = {}) {
  return unfinished && pending === 0 && counted ? previous + 1 : 0;
}

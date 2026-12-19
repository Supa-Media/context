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
  if (unreadable || exit !== 0 || result?.is_error === true) return true;
  const [started, , failed] = Array.isArray(result?.helpers) ? result.helpers : [];
  const progressed = Number.isSafeInteger(started) && started > 0 && Number.isSafeInteger(failed) && failed < started;
  return !(progressed && leftover.length > 0);
}

/**
 * The continuation count after a run: one more for a counted unfinished run, otherwise 0. An uncounted run starts the
 * count again, so it neither backs off the next run (`retryMs(count)`) nor brings the park closer.
 */
export function nextContinuations({ unfinished = false, pending = 0, counted = true, previous = 0 } = {}) {
  return unfinished && pending === 0 && counted ? previous + 1 : 0;
}

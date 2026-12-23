const FIRST_MS = 30_000;
const MAX_MS = 5 * 60 * 1000;

/** Backing off a failed mirror or member send: 30 s, doubling, at most 5 minutes; a clean flush starts again at 30 s. */
export function sendBackoff() {
  let failures = 0;
  let retryAt = null;
  return {
    /** When the next try is due, or null while nothing has failed. */
    at: () => retryAt,
    failed(at) {
      retryAt = at + Math.min(FIRST_MS * 2 ** failures, MAX_MS);
      failures += 1;
      return retryAt;
    },
    cleared() {
      failures = 0;
      retryAt = null;
    },
  };
}

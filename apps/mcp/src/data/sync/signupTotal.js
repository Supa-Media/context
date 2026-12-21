/**
 * The number of people signed up, for tex.lc's "41/100" counter (Dev, 2026-12-20: "a live counter of how many people
 * are currently signed up of our 100"; Dev chose a public count from Context the same night).
 *
 * The Context usage run (`runUsage.js`) already knows it: the export's `accounts`, every account there is now with test
 * users left out, the People page's "Signed up" (Dev, 2026-12-21: the sheet's rows, 39, missed accounts made before
 * its window). Each run writes that one number as a point in its own Analytics Engine dataset, which Tex's
 * Worker reads with its read-only analytics token and serves to tex.lc. A count and nothing else: no person id, day or
 * channel leaves the sheet. Optional: without the binding nothing is written, and tex.lc shows no counter.
 */

/** The fixed index and blob, so a reader picks this point out by name. */
export const SIGNUP_TOTAL_INDEX = "signups";

/** Write one point carrying the total; never throws, so the usage run's answer is never changed by it. */
export function writeSignupTotal(env, total) {
  try {
    const dataset = env?.SIGNUP_TOTALS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return false;
    if (!Number.isInteger(total) || total < 0) return false;
    dataset.writeDataPoint({ indexes: [SIGNUP_TOTAL_INDEX], blobs: [SIGNUP_TOTAL_INDEX], doubles: [total] });
    return true;
  } catch {
    return false;
  }
}

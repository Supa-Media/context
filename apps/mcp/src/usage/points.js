/**
 * The product's own counters, as Analytics Engine points, read back by the staff console and the Context usage run
 * (`apps/convex/functions/lib/adminFns/usageCounts.ts`). They were rows in Convex until 2027-01-02 (SUPA-93).
 *
 * Two datasets of their own, never `context_calls`: that one takes thousands of points a minute and Analytics Engine
 * keeps a share of them, so a person's one point of the day could be the one it dropped (seen on production,
 * 2027-01-02). A call writes one point with every number in it, for the same reason.
 *
 * - `usage_counts` (`USAGE_COUNTS`): indexed by workspace id; `blob1` the client's family, or blank; the numbers in
 *   `USAGE_COLUMNS`' order.
 * - `usage_people` (`USAGE_PEOPLE`): indexed by the person's usage id (`person.js`), which names no account; `blob1`
 *   `wrote` (a note saved in the app) or `called` (an AI client of theirs called a tool).
 *
 * Writing a point never throws and never waits: a missing binding (tests, self-hosting) writes nothing.
 */

import { CLIENT_FAMILIES, USAGE_COLUMNS } from "../../../../packages/shared/src/usageMetrics.cjs";

const WORKSPACE = /^[a-zA-Z0-9_-]{1,128}$/;
const PERSON = /^[0-9a-f]{16}$/;
const FAMILIES = new Set(CLIENT_FAMILIES);
const PERSON_DAY_KINDS = new Set(["wrote", "called"]);

/** One call's counts in one workspace: `counts` maps a name in `USAGE_COLUMNS` to how many. Any other name is let go. */
export function countUsage(env, workspaceId, counts, family = "") {
  try {
    const dataset = env?.USAGE_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    if (typeof workspaceId !== "string" || !WORKSPACE.test(workspaceId)) return;
    const doubles = USAGE_COLUMNS.map((name) => {
      const n = counts.get(name);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 0;
    });
    if (doubles.every((n) => n === 0)) return;
    dataset.writeDataPoint({ indexes: [workspaceId], blobs: [FAMILIES.has(family) ? family : ""], doubles });
  } catch {
    // Counting never fails a call.
  }
}

/** That a person was active today, by their usage id alone. */
export function countPersonDay(env, person, kind) {
  try {
    const dataset = env?.USAGE_PEOPLE;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    if (typeof person !== "string" || !PERSON.test(person) || !PERSON_DAY_KINDS.has(kind)) return;
    dataset.writeDataPoint({ indexes: [person], blobs: [kind], doubles: [1] });
  } catch {
    // Counting never fails a call.
  }
}

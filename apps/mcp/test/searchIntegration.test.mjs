/**
 * Search through the gateway, answered from the workspace's object: the privacy line, a context with more notes than
 * one search indexes, and a note found the moment it is written or moved.
 *
 * The privacy line is two questions. The *content* line: a team search over a term in both a team note and a private
 * one surfaces one path, one snippet set and a count of exactly one. The *inference* line: a team connection's own
 * answer must not change when a note it cannot see changes; three channels did once, see block (d2) of
 * `mainFixture.test.mjs`. Two guards hold both, the tier's own tables in the object and the gateway's `canSee` over
 * what it answers, so neutering either one alone fails nothing here.
 *
 * The blocks that call `syncIndex` directly (the plateau and byte-cap fixtures, the per-note cap, the parallel
 * backfill, the etag-less backend) are about that module alone, which no search through the gateway reaches now. Its
 * byte counter is held against `TextEncoder` by the corpus in `searchIndexer.test.mjs`.
 */

import { createSearchIntegrationHarness } from "./searchIntegration/fixtures.mjs";
import { runSearchIntegrationMainFixtureChecks } from "./searchIntegration/mainFixture.test.mjs";
import { runSearchIntegrationBigBucketChecks } from "./searchIntegration/bigBucket.test.mjs";
import { runSearchIntegrationPerNoteCapChecks } from "./searchIntegration/perNoteCap.test.mjs";
import { runSearchIntegrationBudgetFallbackChecks } from "./searchIntegration/budgetFallback.test.mjs";
import { runSearchIntegrationWriteThenSearchChecks } from "./searchIntegration/writeThenSearch.test.mjs";

/**
 * This file used to hold every one of these checks directly, in one large
 * function that built a single shared harness (a control-plane stub and four
 * in-memory buckets that page and delimit the way R2 does) and ran every
 * section against it in order. It is now a thin facade over
 * `test/searchIntegration/*.test.mjs`, split by scenario, that builds that
 * same harness once and threads it through every section in its original
 * order, so `import { runSearchIntegrationChecks } from
 * "./searchIntegration.test.mjs"` keeps working unchanged.
 */
export async function runSearchIntegrationChecks(check) {
  const harness = await createSearchIntegrationHarness();
  try {
    await runSearchIntegrationMainFixtureChecks(check, harness);
    await runSearchIntegrationBigBucketChecks(check, harness);
    await runSearchIntegrationPerNoteCapChecks(check, harness);
    await runSearchIntegrationBudgetFallbackChecks(check, harness);
    await runSearchIntegrationWriteThenSearchChecks(check, harness);
  } finally {
    harness.restore?.();
  }
}

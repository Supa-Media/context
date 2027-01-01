/** The word search's SQL and ranking against real FTS5, and the client for an old search database (`searchProjection/`). */

import { DatabaseSync } from "./searchProjection/fixtures.mjs";
import { runSearchProjectionWireAndTenancyChecks } from "./searchProjection/wireAndTenancy.test.mjs";
import { runParallelTierChecks } from "./searchProjection/parallelTiers.test.mjs";
import { runSyncReportChecks } from "./searchProjection/syncReport.test.mjs";
import { runServeChecks } from "./searchProjection/serve.test.mjs";
import { runBatchingChecks } from "./searchProjection/batching.test.mjs";
import { runOneTripChecks } from "./searchProjection/oneTrip.test.mjs";
import { runNamedChecks } from "./searchProjection/named.test.mjs";

/**
 * This file used to hold every one of these checks directly, in one
 * 2,404-line function. It is now a thin facade over
 * `test/searchProjection/*.test.mjs`, split by scenario — each stands up its
 * own D1/S3/control-plane fixture, so none of them share mutable state with
 * another — and runs them in their original order, so `import {
 * runSearchProjectionChecks } from "./searchProjection.test.mjs"` keeps
 * working unchanged.
 */
export async function runSearchProjectionChecks(check) {
  if (!DatabaseSync) {
    check(
      "node:sqlite is available, so the projection can be checked against real SQL",
      false,
    );
    return;
  }
  await runSearchProjectionWireAndTenancyChecks(check);
  await runParallelTierChecks(check);
  await runSyncReportChecks(check);
  await runServeChecks(check);
  await runBatchingChecks(check);
  await runOneTripChecks(check);
  await runNamedChecks(check);
}

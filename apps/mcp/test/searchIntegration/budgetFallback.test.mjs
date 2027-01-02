/**
 * The subrequest budget as a deployment setting, and a backend whose
 * listings carry no etag at all. See searchIntegration.test.mjs for the module overview.
 */

import { withServedTree } from "../servedTree.mjs";
import { PRIVACY_MANIFEST, R2Store, createBucket, createSearchBudget, searchIndex, syncIndex } from "./fixtures.mjs";

export async function runSearchIntegrationBudgetFallbackChecks(check, harness) {
  const { big, env } = harness;

    // A backend whose listings carry no etag at all — a listing carries
    // `uploaded` and `size` and nothing else. The diff has to converge
    // on those two or the index is rebuilt from scratch on every single search,
    // which is the failure this whole module exists to remove wearing a
    // different hat.
    const noEtagBucket = createBucket();
    noEtagBucket.listEtags = false;
    noEtagBucket.seed("privacy.md", PRIVACY_MANIFEST);
    noEtagBucket.seed("1-projects/one.md", "# One\n\nA NARWHAL swims past.\n");
    noEtagBucket.seed("1-projects/two.md", "# Two\n\nAnother NARWHAL entirely.\n");
    const noEtagStore = withServedTree(new R2Store(noEtagBucket));
    const firstPass = await syncIndex(noEtagStore, { budget: createSearchBudget(50) });
    noEtagBucket.resetCounts();
    const secondPass = await syncIndex(noEtagStore, { budget: createSearchBudget(50) });
    check(
      "a listing with no etag still converges, on the timestamp and size it does report",
      firstPass.index.docs.size === 2 &&
        secondPass.pending === 0 &&
        noEtagBucket.counts.noteGets.length === 0 &&
        noEtagBucket.counts.put === 0 &&
        searchIndex(secondPass.index, "narwhal").length === 2
    );

}

/**
 * What a miss's refresh did, reported on the answer: `refresh` is `none` when
 * no listing was asked for, `listed` when the bucket was listed and the miss
 * stood, `found` when the listing turned up the hit. The search trace records
 * it, so a slow miss can be told from a miss that never listed anything.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchBudget } from "../src/search/maintain.js";
import { searchIndexedNotes } from "../src/search/visible.js";
import { converge, createBucket } from "./commsSearchIndex/fixtures.mjs";

function options(query, extra = {}) {
  return {
    isVisible: () => true,
    isIndexable: (key) => key.endsWith(".md"),
    query,
    budget: createSearchBudget(2000),
    refreshOnMiss: true,
    ...extra,
  };
}

test("a miss reports whether its refresh listed the bucket", async () => {
  const bucket = createBucket();
  bucket.seed("1-projects/plan.md", "# Plan\n\nThe quokkaplan ships in March.\n");
  await converge(bucket);

  const listed = await searchIndexedNotes(bucket, options("zebrawordnotthere"));
  assert.equal(listed.indexed, true);
  assert.equal(listed.hits.length, 0);
  assert.equal(listed.refresh, "listed", "a converged miss lists once and says the miss stood");

  const asked = await searchIndexedNotes(bucket, options("zebrawordnotthere", { refreshOnMiss: false }));
  assert.equal(asked.refresh, "none", "no listing is asked for when refreshOnMiss is off");

  const hit = await searchIndexedNotes(bucket, options("quokkaplan"));
  assert.equal(hit.refresh, "none", "a hit never buys a listing");

  bucket.seed("1-projects/new.md", "# New\n\nThe lantern protocol is here.\n");
  const found = await searchIndexedNotes(bucket, options("lantern"));
  assert.equal(found.refresh, "found", "the listing turned up a note written after convergence");
  assert.equal(found.hits.length, 1);
});

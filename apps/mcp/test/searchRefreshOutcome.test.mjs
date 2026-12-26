/**
 * What a miss's refresh did, reported on the answer: `refresh` is `none` when
 * no listing was asked for, `listed` when the bucket was listed and the index
 * did not change, `rechecked` when the listing changed the index but the re-ask
 * still missed, `found` when the listing turned up the hit. A listing that ran
 * also reports its counts (`refreshWork`). The search trace records it, so a
 * slow miss can be told from a miss that never listed anything.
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
  assert.equal(listed.refreshWork.touched, 0);
  assert.equal(listed.refreshWork.removed, 0);
  assert.equal(listed.refreshWork.pending, 0);
  assert.equal(listed.refreshWork.truncated, false);
  // The listing read the bucket: at least its root page and one folder page, and
  // the note it found there. A changed-nothing listing still shows its cost.
  assert.ok(listed.refreshWork.pages >= 2, `a listing reads at least two pages, got ${listed.refreshWork.pages}`);
  assert.ok(listed.refreshWork.objects >= 1, `a listing reads the note it finds, got ${listed.refreshWork.objects}`);

  const asked = await searchIndexedNotes(bucket, options("zebrawordnotthere", { refreshOnMiss: false }));
  assert.equal(asked.refresh, "none", "no listing is asked for when refreshOnMiss is off");

  // A listing that changes the index but finds no hit for this query: the miss
  // stands, and it is reported as rechecked, not as a plain listing.
  bucket.seed("1-projects/unrelated.md", "# Unrelated\n\nNothing to see here.\n");
  const rechecked = await searchIndexedNotes(bucket, options("zebrawordnotthere"));
  assert.equal(rechecked.refresh, "rechecked", "a changed index with no matching hit is a recheck");
  assert.equal(rechecked.hits.length, 0);
  assert.equal(rechecked.refreshWork.touched >= 1, true, "the listing reports the note it moved");

  const hit = await searchIndexedNotes(bucket, options("quokkaplan"));
  assert.equal(hit.refresh, "none", "a hit never buys a listing");

  bucket.seed("1-projects/new.md", "# New\n\nThe lantern protocol is here.\n");
  const found = await searchIndexedNotes(bucket, options("lantern"));
  assert.equal(found.refresh, "found", "the listing turned up a note written after convergence");
  assert.equal(found.hits.length, 1);
});

test("the gateway's timing row carries the refresh outcome to the control plane", async () => {
  const { reportCountedSearch, searchTimingFields, holdSearchTiming } = await import("../src/search/quality.js");
  // A plain timing: the outcome is passed on as it was given.
  const plain = await searchTimingFields("ws-1", { answeredBy: "index", found: false, ms: 7, refresh: "listed" }, null);
  assert.equal(plain.refresh, "listed");
  const work = { touched: 2, removed: 0, pending: 0, truncated: false, pages: 3, objects: 41 };
  const counted = await searchTimingFields("ws-1", { answeredBy: "index", found: false, ms: 7, refresh: "rechecked", refreshWork: work }, null);
  assert.deepEqual([counted.refresh, counted.refreshWork], ["rechecked", work]);
  // No outcome given (fast or scan answers): the row is the timing row it always was.
  const fast = await searchTimingFields("ws-1", { answeredBy: "fast", found: true, ms: 7 }, null);
  assert.equal("refresh" in fast, false);
  // The counted row for a search that was held: the outcome is on it.
  const sent = [];
  const store = { searchRowPending: true, actor: undefined, searchSurface: "ai", reportSearchTiming: (row) => sent.push(row) };
  holdSearchTiming(store, "index", 9, "found", work);
  reportCountedSearch(store, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].refresh, "found");
  assert.equal(sent[0].answeredBy, "index");
  // The listing's counts, pages and objects included, reach the row that is sent.
  assert.deepEqual(sent[0].refreshWork, work);
});

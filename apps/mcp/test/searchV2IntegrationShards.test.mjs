/**
 * The v2 shard checks: a shard the budget could not open is a floor and not an empty
 * shard, the total is a floor when the walk is starved, and a bucket v1 cannot converge
 * on converges under v2. The rest of the checks are in searchV2Integration.test.mjs.
 */

import { withServedTree } from "./servedTree.mjs";
import { R2Store } from "../src/store/r2.js";
import { SEARCH_INDEX_KEY, createSearchBudget, syncIndex } from "../src/search/maintain.js";
import { parseIndex } from "../src/search/indexer.js";
import {
  MANIFEST_KEY,
  emptyManifest,
  parseShard,
  serializeManifest,
  shardKey,
  syncShardedIndex,
} from "../src/search/shards.js";
import {
  PRIVACY_MANIFEST,
  createBucket,
  storedManifest,
  indexedPaths,
  byteLength,
} from "./searchV2IntegrationFixtures.mjs";

export async function runSearchV2IntegrationShardChecks(check) {
  // -- (c) THE WHOLE POINT: a bucket v1 cannot converge on, converged ------
  //
  // Driven at module level rather than through the worker, and deliberately:
  // the byte caps are injectable parameters on the two sync functions and
  // nothing in production passes them, so there is no way to reach this
  // through a tool call — and building twelve real megabytes of index would
  // take thousands of notes and minutes of wall clock. What the fixture
  // proves is the shape, at a cap small enough to run: **one number, applied
  // to v1's single object and to each v2 shard, is a plateau for one and a
  // convergence for the other.**
  //
  // The distinct vocabulary per note is what makes the index grow with the
  // corpus rather than with its filler — the contact-heavy vocabulary of the
  // live workspace that hit the real ceiling.
  {
    const seedNotes = (bucket) => {
      bucket.seed("privacy.md", PRIVACY_MANIFEST);
      for (let n = 0; n < 80; n += 1) {
        bucket.seed(
          `1-projects/grow/note-${String(n).padStart(3, "0")}.md`,
          `# Grow ${n}\n\nunique${n} vocabulary${n} marker${n} distinct${n} separate${n} filler\n`
        );
      }
    };

    // Both indexes built once with no cap at all, to measure what a cap has
    // to sit between: v1's whole object above it, v2's largest shard below.
    const measureV1 = createBucket();
    seedNotes(measureV1);
    await syncIndex(withServedTree(new R2Store(measureV1)), { budget: createSearchBudget(400) });
    const wholeIndexBytes = byteLength(measureV1.objects.get(SEARCH_INDEX_KEY).body);

    const measureV2 = createBucket();
    seedNotes(measureV2);
    // Sixteen shards, chosen at creation as `chooseShardCount` would for a
    // workspace sixteen times this size. The sizing formula is not what is under
    // test here; what a shard costs to store is.
    measureV2.seed(MANIFEST_KEY, serializeManifest(emptyManifest(16)));
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const pass = await syncShardedIndex(withServedTree(new R2Store(measureV2)), {
        budget: createSearchBudget(400),
      });
      if (pass.pending === 0) break;
    }
    let largestShardBytes = 0;
    for (let id = 0; id < 16; id += 1) {
      const stored = measureV2.objects.get(shardKey(id));
      if (stored) largestShardBytes = Math.max(largestShardBytes, byteLength(stored.body));
    }
    // Halfway between the two, so the fixture is not one byte from either
    // side of its own claim.
    const cap = Math.floor((largestShardBytes + wholeIndexBytes) / 2);

    const v1Bucket = createBucket();
    seedNotes(v1Bucket);
    const v1Store = withServedTree(new R2Store(v1Bucket));
    // Five passes, unconditionally: v1's `pending` describes what it built in
    // memory, not what it stored, so a refused write reports a clean pass and
    // "run it until it says it is done" would stop after the first one.
    let v1Pass = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      v1Pass = await syncIndex(v1Store, { budget: createSearchBudget(400), byteCap: cap });
    }
    const v1Stored = v1Bucket.objects.get(SEARCH_INDEX_KEY);
    const v1StoredDocs = v1Stored ? parseIndex(v1Stored.body)?.docs.size ?? 0 : 0;

    const v2Bucket = createBucket();
    seedNotes(v2Bucket);
    v2Bucket.seed(MANIFEST_KEY, serializeManifest(emptyManifest(16)));
    const v2Store = withServedTree(new R2Store(v2Bucket));
    let v2Pass = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      v2Pass = await syncShardedIndex(v2Store, {
        budget: createSearchBudget(400),
        shardByteCap: cap,
      });
      if (v2Pass.pending === 0) break;
    }
    const v2StoredDocs = indexedPaths(v2Bucket);

    check(
      "the fixture is honest: one cap, above every v2 shard and below v1's single object",
      largestShardBytes > 0 && largestShardBytes < cap && cap < wholeIndexBytes
    );
    check(
      "under that cap v1 plateaus — the stored index never holds the corpus, however many passes run",
      v1StoredDocs < 80 && v1Pass !== null
    );
    check(
      "and v2 converges on the same bucket under the same number, one shard at a time",
      v2Pass.pending === 0 &&
        v2StoredDocs.length === 80 &&
        new Set(v2StoredDocs).size === 80 &&
        v2Pass.manifestOverflow === false
    );
    check(
      "with every shard it wrote small enough for the same cap to read back",
      (() => {
        const manifest = storedManifest(v2Bucket);
        for (let id = 0; id < manifest.shardCount; id += 1) {
          const stored = v2Bucket.objects.get(shardKey(id));
          if (!stored) continue;
          if (byteLength(stored.body) > cap) return false;
          if (parseShard(stored.body, cap) === null) return false;
        }
        return true;
      })()
    );
  }
}

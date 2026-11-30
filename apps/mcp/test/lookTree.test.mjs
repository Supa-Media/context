/**
 * The served tree listing's wait and refusals (`src/tree/served.js`,
 * `servedListingStore`): a caller may ask for a longer wait than the control
 * plane client's 6 seconds (a check-in's listing does), a tool's own listing
 * passes none, and every refusal is the one `TreeUnavailable` carrying a code
 * that says why it could not list (2026-10-28: a large tree built from parents
 * passed the 6 second wait, and nothing in any log said why).
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *
 * 1. `servedListingStore` dropping its `timeoutMs`: "a longer wait is passed to
 *    the tree" fails.
 */
import "./gatewayConnected.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { servedListingStore, TreeUnavailable } from "../src/tree/served.js";
import { ControlPlaneError } from "../src/controlPlane/client.js";

/** A store whose tree answers from `answers` in turn, recording the options each request carried. */
function treeStore(answers) {
  const asked = [];
  const store = {};
  store.treeManifest = async (page, options) => {
    asked.push({ page, options });
    const next = answers[Math.min(asked.length - 1, answers.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  };
  return { store, asked };
}

const SERVED = { served: true, entries: [{ path: "notes/a.md", etag: "e1", updatedAt: 1 }], cursor: null };
const LONG_WAIT_MS = 25_000;

test("a longer wait is passed to the tree, and a tool's own listing passes none", async () => {
  const { store, asked } = treeStore([SERVED]);
  const listed = await servedListingStore(store, { timeoutMs: LONG_WAIT_MS }).treeEntries();
  assert.deepEqual(listed.map((entry) => entry.key), ["notes/a.md"]);
  assert.equal(asked[0].options.timeoutMs, LONG_WAIT_MS);
  assert.ok(LONG_WAIT_MS > 6_000);
  // A tool's own listing passes no wait of its own: the control plane client's 6 seconds hold.
  const tool = treeStore([SERVED]);
  await servedListingStore(tool.store).treeEntries();
  assert.equal(tool.asked[0].options, undefined);
});

test("a tree that cannot be listed says why as a code", async () => {
  const code = (answers) => servedListingStore(treeStore(answers).store).treeEntries().then(() => null, (error) => error.code);
  assert.equal(await code([new ControlPlaneError("timed out")]), "timed_out");
  assert.equal(await code([{ served: false }]), "not_served");
  assert.equal(await code([new ControlPlaneError("request failed")]), "failed");
  assert.equal(await code([{ served: true, entries: [], cursor: "same" }]), "endless");
  // No control plane at all is refused, never listed from the bucket.
  const bucketOnly = servedListingStore({ list: async () => assert.fail("listed the bucket") });
  await assert.rejects(bucketOnly.treeEntries(), (error) => error instanceof TreeUnavailable && error.code === "unreachable");
});

test("every refusal is still the one TreeUnavailable a tool tells the agent about", async () => {
  const { store } = treeStore([new ControlPlaneError("timed out")]);
  await assert.rejects(servedListingStore(store).treeEntries(), (error) => error instanceof TreeUnavailable && error.code === "timed_out");
});

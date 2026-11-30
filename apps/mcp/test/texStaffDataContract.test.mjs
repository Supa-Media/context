/**
 * The staff-data and Feedback-switch calls Context's console makes of Tex's Worker
 * (`packages/shared/src/texContract/staffData.cjs`, contract 0.4.0). Each request is read strictly, so nothing but the
 * named fields of a known op crosses to Tex, and only one plausible bearer is passed on.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { STAFF_DATA_OPS, MAX_TOKEN_CHARS, staffDataRequest, sharingRequest, bearerOf } = require("../../../packages/shared/src/texContract/staffData.cjs");

test("a staff call keeps only its op's own fields", () => {
  assert.deepEqual([...STAFF_DATA_OPS], ["stats", "spend", "review_scores"]);
  assert.deepEqual(staffDataRequest({ op: "stats", from: 1, to: 2, days: 9, person: "+15550000001" }), { op: "stats", from: 1, to: 2 });
  assert.deepEqual(staffDataRequest({ op: "spend", days: 7, from: 1 }), { op: "spend", days: 7 });
  assert.deepEqual(staffDataRequest({ op: "review_scores" }), { op: "review_scores" });
  assert.deepEqual(staffDataRequest({ op: "stats", from: "1", to: Number.NaN }), { op: "stats" });
});

test("an unknown op or a body that is not an object is refused", () => {
  for (const body of [null, undefined, "stats", [], { op: "delete" }, { op: "__proto__" }, {}]) assert.equal(staffDataRequest(body), null);
});

test("the Feedback switch passes a boolean share or only asks", () => {
  assert.deepEqual(sharingRequest({}), {});
  assert.deepEqual(sharingRequest({ share: true, userId: "u1" }), { share: true });
  assert.deepEqual(sharingRequest({ share: false }), { share: false });
  for (const body of [null, [], { share: "yes" }, { share: 1 }]) assert.equal(sharingRequest(body), null);
});

test("only one plausible bearer is passed on", () => {
  assert.equal(bearerOf("Bearer abc.def-ghi_jk"), "abc.def-ghi_jk");
  assert.equal(bearerOf("Basic abc"), null);
  assert.equal(bearerOf("Bearer a b"), null);
  assert.equal(bearerOf("Bearer a\r\nX-Other: 1"), null);
  assert.equal(bearerOf(undefined), null);
  assert.equal(bearerOf(`Bearer ${"a".repeat(MAX_TOKEN_CHARS + 1)}`), null);
  assert.equal(bearerOf(`Bearer ${"a".repeat(MAX_TOKEN_CHARS)}`), "a".repeat(MAX_TOKEN_CHARS));
});

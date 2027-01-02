import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { baseline, counted, loadingByHand, lowered, problems } from "./sdk-pages.mjs";

test("no page has gained a loading state of its own", () => {
  assert.deepEqual(problems(counted(), JSON.parse(readFileSync(baseline, "utf8"))), []);
});

test("the ways a page writes one are seen, and words about them are not", () => {
  for (const code of ['if (read.kind === "loading") return null;', "return <Loading words='x' />;", "<LoadingGroup>", "const held = useDetailsHold(a, b, c);"]) assert.equal(loadingByHand(code), 1, code);
  assert.equal(loadingByHand('// <Loading>\n/* kind === "loading" */\nconst loading = 1;'), 0);
});

test("a new one fails, a moved page lowers its count, and writing never raises one", () => {
  assert.equal(problems({ "a.tsx": 2 }, { "a.tsx": 1 }).length, 1);
  assert.equal(problems({ "b.tsx": 1 }, {}).length, 1);
  assert.equal(problems({}, { "a.tsx": 1 }).length, 1);
  assert.deepEqual(lowered({ "a.tsx": 3, "b.tsx": 1 }, { "a.tsx": 2, "c.tsx": 1 }), { "a.tsx": 2 });
});

test("a file that moved keeps its count, and gains none on the way", () => {
  assert.deepEqual(problems({ "new/a.tsx": 2 }, { "old/a.tsx": 2 }), []);
  assert.equal(problems({ "new/a.tsx": 3 }, { "old/a.tsx": 2 }).length, 1);
  assert.deepEqual(lowered({ "new/a.tsx": 2 }, { "old/a.tsx": 2 }), { "new/a.tsx": 2 });
});

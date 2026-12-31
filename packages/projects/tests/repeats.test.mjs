import test from "node:test";
import assert from "node:assert/strict";
import { settleRepeat } from "../repeats.js";

const at = (path, created) => ({ path, created });

const off = { at: 20, last: 5 };

test("the one note there before Projects went off keeps the number, and each made since is a copy", () => {
  assert.deepEqual(settleRepeat(5, [at("copy.md", 30), at("real.md", 10), at("later.md", 20)], off), { keep: "real.md", copies: ["copy.md", "later.md"] });
});

test("nothing is settled where it can't be told which is the copy", () => {
  for (const [why, n, notes, when] of [
    ["both were there before", 5, [at("a.md", 10), at("b.md", 11)], off],
    ["both came after", 5, [at("a.md", 21), at("b.md", 22)], off],
    ["the number was given out after, so the older note had it typed in", 6, [at("a.md", 10), at("b.md", 30)], off],
    ["it was never off, or nobody knows when", 5, [at("a.md", 10), at("b.md", 30)], null],
    ["one has no date", 5, [at("a.md", 10), at("b.md", null)], off],
    ["only one holds it", 5, [at("a.md", 10)], off],
  ]) assert.equal(settleRepeat(n, notes, when), null, why);
});

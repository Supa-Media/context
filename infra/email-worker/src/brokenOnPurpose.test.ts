import { expect, it } from "vitest";

// SUPA-412's broken-suite test. This branch never merges.
it("fails on purpose, to turn a full run red on a branch", () => {
  expect("red").toBe("green");
});

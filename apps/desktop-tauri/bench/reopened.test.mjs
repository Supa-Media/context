import assert from "node:assert/strict";
import { test } from "node:test";

import { judge } from "./reopened.mjs";

const SHOWN = 1_000_000;
const from = (pictures) => pictures.map(([at, middle]) => [SHOWN + at, middle]);

test("a window that opens light passes, also when it is pictured just before it is listed", () => {
  // As a GitHub Mac recorded it on Dec 25, 2026.
  const pictures = from([[-1795, 0], [-798, 0], [-0.4, 253], [450, 253], [1826, 249], [2843, 230]]);
  assert.deepEqual(judge(SHOWN, pictures), { took: 0, problems: [] });
});

test("a window with a dark ground is noticed", () => {
  // The same Mac, with the app's light ground made dark on purpose.
  const { took, problems } = judge(SHOWN, from([[-1065, 0], [55, 15], [1000, 15], [2169, 253], [4839, 230]]));
  assert.equal(took, 2169);
  assert.equal(problems.length, 2);
});

test("a black window that leaves no picture on a black desktop is noticed by the time", () => {
  assert.match(judge(SHOWN, from([[-798, 0], [450, 253]])).problems.join(), /not light until 450 ms/);
});

test("seeing nothing does not pass", () => {
  assert.equal(judge(Number.NaN, from([[0, 253]])).problems.length, 1);
  assert.equal(judge(SHOWN, from([[-900, 253]])).problems.length, 1);
  assert.equal(judge(SHOWN, from([[10, 15]])).problems.length, 1);
});

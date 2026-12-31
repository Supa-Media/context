/** `area-use-census.mjs`: each kind of use counts a workspace once, and nothing of a workspace leaves it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { census, idsOf } from "./area-use-census.mjs";

const none = { folder: true, areas: 0, owned: 0, measured: 0, routines: 0, sent: 0, unread: 0 };
const uses = {
  empty: none,
  owned: { ...none, areas: 4, owned: 3, measured: 2 },
  sent: { ...none, areas: 1, routines: 5, sent: 2, unread: 1 },
  away: null,
};
const call = (name, { workspaceId, operation }) => {
  assert.equal(name, "functions/files:runFileOperation");
  assert.deepEqual(operation, { kind: "areaUse" });
  if (workspaceId === "broken") throw new Error("a secret word");
  return { kind: "areaUse", use: uses[workspaceId] };
};

test("a workspace counts once for each kind of use, and one that can't answer is no zero", () => {
  const totals = census(["empty", "owned", "sent", "away", "broken"], call);
  assert.deepEqual(totals, { workspaces: 5, unanswered: 2, partly: 1, folder: 3, areas: 2, owner: 1, goalOrMetric: 1, routine: 1, routineSent30Days: 1, ownerGoalOrSent: 2 });
});

test("a list with nothing or a hole in it is refused", () => {
  assert.deepEqual(idsOf([{ _id: "a" }, { _id: "b" }, { _id: "a" }]), ["a", "b"]);
  assert.throws(() => idsOf([]), /listing/);
  assert.throws(() => idsOf([{ _id: "a" }, {}]), /listing/);
});

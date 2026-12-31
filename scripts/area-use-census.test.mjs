/** `area-use-census.mjs`: each kind of use counts a workspace once, and nothing of a workspace leaves it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { census, idsOf, refusal } from "./area-use-census.mjs";

const none = { folder: true, areas: 0, owned: 0, measured: 0, routines: 0, due: 0, unread: 0 };
const uses = {
  empty: none,
  owned: { ...none, areas: 4, owned: 3, measured: 2 },
  sent: { ...none, areas: 1, routines: 5, due: 2, unread: 1 },
  away: null,
};
const call = (name, { workspaceId, operation }) => {
  assert.equal(name, "functions/files:runFileOperation");
  assert.equal(operation.kind, "areaUse");
  if (workspaceId === "broken") throw Object.assign(new Error("a secret word"), { stderr: Buffer.from("a secret path, STORAGE_NOT_CONNECTED") });
  const use = uses[workspaceId];
  const used = use === null ? "unsure" : use.owned || use.due ? "yes" : "no";
  const recorded = operation.keep === "record" && used !== "no";
  return { kind: "areaUse", use, why: use === null ? "notHome" : null, keep: { used, was: workspaceId === "owned" ? "on" : "undecided", recorded: recorded && workspaceId !== "owned", told: recorded } };
};

test("a workspace counts once for each kind of use, and one that can't answer is no zero", () => {
  const totals = census(["empty", "owned", "sent", "away", "broken"], call);
  assert.deepEqual(totals, { workspaces: 5, unanswered: 2, partly: 1, folder: 3, areas: 2, owner: 1, goalOrMetric: 1, routine: 1, routineDue30Days: 1, ownerGoalOrDue: 2, quietRoutine: 0, missed: 0, why: { notHome: 1, STORAGE_NOT_CONNECTED: 1 }, switch: { undecided: 3, on: 1 }, unreached: {}, toKeep: 3, recorded: 0, told: 0 });
  const { recorded, told } = census(["empty", "owned", "sent", "away"], call, "record");
  assert.deepEqual({ recorded, told }, { recorded: 2, told: 3 });
});

test("a list with nothing or a hole in it is refused", () => {
  assert.deepEqual(idsOf([{ _id: "a" }, { _id: "b" }, { _id: "a" }]), ["a", "b"]);
  assert.throws(() => idsOf([]), /listing/);
  assert.throws(() => idsOf([{ _id: "a" }, {}]), /listing/);
});

test("a routine beside no other use counts only where it would stop, and a switch that can't be reached is named", () => {
  const at = (keep) => census(["one"], () => ({ kind: "areaUse", use: { ...none, areas: 1, routines: 2 }, why: null, keep: { recorded: false, told: false, ...keep } }));
  const said = (keep) => { const { quietRoutine, missed } = at(keep); return [quietRoutine, missed]; };
  assert.deepEqual(said({ used: "no", was: "undecided" }), [1, 0]);
  assert.deepEqual(said({ used: "no", was: "failed" }), [1, 0]);
  assert.deepEqual(said({ used: "no", was: "on" }), [0, 0]);
  assert.deepEqual(said({ used: "unsure", was: "failed" }), [0, 1]);
});

test("nothing is recorded after a count far from the expected one, or beside a routine that would stop", () => {
  assert.equal(refusal({ ownerGoalOrDue: 6, quietRoutine: 0 }, 5), null);
  assert.match(refusal({ ownerGoalOrDue: 9, quietRoutine: 0 }, 5), /far from/);
  assert.match(refusal({ ownerGoalOrDue: 5, quietRoutine: 1 }, 5), /routine/);
});

test("a workspace that gives neither a count nor its switch is said by its reason, and one on a computer isn't called empty", () => {
  const silent = (name, { workspaceId, operation }) => {
    if (operation.kind === "areaUse") return { kind: "areaUse", use: null, why: "notHome", keep: { used: "unsure", was: "failed", recorded: false, told: false } };
    assert.deepEqual(operation, { kind: "contextAppKeep", appId: "areas", dryRun: true });
    assert.notEqual(workspaceId, "mac");
    if (workspaceId === "back") return { kind: "contextAppKept", was: "undecided", states: null };
    throw Object.assign(new Error("a secret word"), { stderr: Buffer.from(workspaceId === "bare" ? "a secret path, STORAGE_NOT_CONNECTED" : "a secret path") });
  };
  const totals = census(["mac", "bare", "odd", "back"], silent, "look", new Set(["mac"]));
  assert.deepEqual(totals.unreached, { onAComputer: 1, STORAGE_NOT_CONNECTED: 1, other: 1, answered: 1 });
  assert.equal(totals.missed, 4);
});

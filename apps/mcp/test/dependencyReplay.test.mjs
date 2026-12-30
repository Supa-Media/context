import assert from "node:assert/strict";
import { test } from "node:test";
import { replayStep } from "../src/approvals/dependencyReplay.js";

const args = {
  workspace: "w",
  project: "p",
  step: "s",
  revision: "r",
  owner: "o",
  dependencies: [
    { id: "a", actor: "x" },
    { id: "b", actor: "y" },
  ],
  receipts: [],
  dispatched: [],
};

test("waits only for dependencies without an exactly scoped receipt", () => {
  const result = replayStep({
    ...args,
    receipts: [
      { workspace: "w", project: "p", step: "s", revision: "r", id: "a", actor: "x" },
      { workspace: "other", project: "p", step: "s", revision: "r", id: "b", actor: "y" },
    ],
  });
  assert.deepEqual(result.waiting, [{ id: "b", actor: "y" }]);
  assert.equal(result.resume, null);
});

test("resumes once when all scoped dependencies are met", () => {
  const receipts = args.dependencies.map(({ id, actor }) => ({
    workspace: "w",
    project: "p",
    step: "s",
    revision: "r",
    id,
    actor,
  }));
  const result = replayStep({ ...args, receipts });
  assert.deepEqual(result.waiting, []);
  assert.deepEqual(result.resume, { owner: "o", key: JSON.stringify(["w", "p", "s", "r"]) });
  assert.equal(replayStep({ ...args, receipts, dispatched: [result.resume.key] }).resume, null);
});

test("does not resume without dependencies and fails closed on malformed or duplicate ids", () => {
  assert.equal(replayStep({ ...args, dependencies: [] }).resume, null);
  assert.throws(() => replayStep({ ...args, dependencies: [{ id: "", actor: "x" }] }), TypeError);
  assert.throws(
    () =>
      replayStep({
        ...args,
        dependencies: [
          { id: "a", actor: "x" },
          { id: "a", actor: "y" },
        ],
      }),
    TypeError,
  );
});

test("scope key is collision safe", () => {
  const first = replayStep(args).waiting;
  assert.equal(first.length, 2);
  const a = replayStep({
    ...args,
    dependencies: [{ id: "x", actor: "a" }],
    receipts: [{ workspace: "w", project: "p", step: "s", revision: "r", id: "x", actor: "a" }],
  }).resume;
  const b = replayStep({
    ...args,
    workspace: "w|p",
    project: "s",
    step: "r",
    revision: "z",
    dependencies: [{ id: "x", actor: "a" }],
    receipts: [{ workspace: "w|p", project: "s", step: "r", revision: "z", id: "x", actor: "a" }],
  });
  assert.notEqual(a.key, b.resume.key);
});

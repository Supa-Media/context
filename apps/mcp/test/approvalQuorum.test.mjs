import test from "node:test";
import assert from "node:assert/strict";
import { evaluateQuorum } from "../src/approvals/approvalQuorum.js";

const positions = [
  { id: "a", actor: "bot-a", kind: "bot" },
  { id: "b", actor: "bot-b", kind: "bot" },
  { id: "c", actor: "person", kind: "human" },
];
const policy = { botApprovals: 2, eligiblePositions: ["a", "b"], allowProposerVote: false, escalateAfterMs: 1000 };
const run = (votes, now = 500, opts = {}) =>
  evaluateQuorum({ policy: { ...policy, ...opts }, positions, proposer: "person", votes, openedAt: 0, now });

test("requires distinct qualified bot actors", () => {
  assert.equal(run([{ actor: "bot-a", position: "a", outcome: "approve" }]).status, "pending");
  assert.equal(
    run([
      { actor: "bot-a", position: "a", outcome: "approve" },
      { actor: "bot-b", position: "b", outcome: "approve" },
    ]).status,
    "approved",
  );
  assert.equal(
    run([
      { actor: "bot-a", position: "a", outcome: "approve" },
      { actor: "bot-a", position: "b", outcome: "approve" },
    ]).status,
    "pending",
  );
});

test("conflict, decline, impossible quorum and timeout escalate", () => {
  assert.equal(
    run([
      { actor: "bot-a", position: "a", outcome: "approve" },
      { actor: "bot-a", position: "a", outcome: "decline" },
    ]).status,
    "escalate",
  );
  assert.equal(run([{ actor: "bot-a", position: "a", outcome: "decline" }]).status, "escalate");
  assert.equal(run([], 500, { botApprovals: 3 }).status, "escalate");
  assert.equal(run([], 1000).status, "escalate");
});
test("a qualified bot must vote in an eligible position", () => {
  const result = evaluateQuorum({
    policy,
    positions: [...positions, { id: "other", actor: "bot-a", kind: "bot" }],
    proposer: "person",
    votes: [{ actor: "bot-a", position: "other", outcome: "approve" }],
    openedAt: 0,
    now: 5,
  });
  assert.deepEqual(result.approved, []);
});

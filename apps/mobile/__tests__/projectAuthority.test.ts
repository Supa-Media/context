import { expect, test } from "@jest/globals";
import {
  areaOwners,
  orderedPositions,
  approvalVote,
} from "../features/console/settings/organization/projectAuthority";

const positions = [
  { id: "engineer", parent: "lead", actor: "agent", kind: "agent", areas: ["speed"] },
  { id: "lead", parent: null, actor: "owner", kind: "human", areas: ["speed"] },
];

test("the organization follows reporting lines and areas may have distinct owners", () => {
  expect(orderedPositions(positions).map(({ position, depth }) => [position.id, depth])).toEqual([
    ["lead", 0],
    ["engineer", 1],
  ]);
  expect(areaOwners(positions, "speed").map((position) => position.id)).toEqual(["engineer", "lead"]);
});

test("a pending confirmation is bound to the reviewed version and acting position", () => {
  const review = { id: "review", version: 2, eligible: ["lead"], approved: [] };
  expect(approvalVote(review, { position: "lead", version: 1, outcome: "approve" }, "yes")).toBeNull();
  expect(approvalVote(review, { position: "engineer", version: 2, outcome: "approve" }, "yes")).toBeNull();
  expect(approvalVote(review, { position: "lead", version: 2, outcome: "decline" }, " wait ")).toMatchObject({
    id: "review",
    expectedVersion: 2,
    position: "lead",
    outcome: "decline",
    reason: "wait",
  });
});

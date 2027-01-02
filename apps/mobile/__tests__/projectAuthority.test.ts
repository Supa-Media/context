import { expect, jest, test } from "@jest/globals";
import {
  areaOwners,
  orderedPositions,
  approvalVote,
  requestAuthority,
  AUTHORITY_TIMEOUT_MS,
} from "../../../packages/organization/screens/settings/projectAuthority";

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

test("a slow chart read is waited for past the 30 s data-sync default, then reported unreachable", async () => {
  jest.useFakeTimers();
  try {
    let aborted = false;
    const fetchImpl = ((_url: string, init: { signal?: AbortSignal }) =>
      new Promise((resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
        // The gateway answers after 45 s, as the Organization panel's chart read did on a busy workspace.
        setTimeout(() => resolve(new Response(JSON.stringify({ version: 3, chart: null }), { status: 200 })), 45_000);
      })) as unknown as typeof fetch;
    const answer = requestAuthority({ url: "https://mcp.test/@w/files/project-authority", workspaceId: "w", request: { action: "chart" } as never, token: async () => "t", fetchImpl });
    await jest.advanceTimersByTimeAsync(45_000);
    expect(aborted).toBe(false);
    await expect(answer).resolves.toMatchObject({ version: 3 });

    const never = ((_url: string, init: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    const stuck = requestAuthority({ url: "https://mcp.test/@w/files/project-authority", workspaceId: "w", request: { action: "chart" } as never, token: async () => "t", fetchImpl: never });
    const settled = expect(stuck).rejects.toThrow("Couldn’t reach the workspace");
    await jest.advanceTimersByTimeAsync(AUTHORITY_TIMEOUT_MS);
    await settled;
  } finally {
    jest.useRealTimers();
  }
});

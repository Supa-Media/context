import { expect, test } from "@jest/globals";
import { personalGrants } from "@context/sdk/personalGrants";
import { personalLists as partition } from "../features/console/liveConsole/personalLists";
import { perWorkspaceQueries } from "../features/console/liveConsole/derive";
import type { WorkspaceSummary } from "../features/console/liveConsole/summaries";

function personalLists(current: WorkspaceSummary[], checks: WorkspaceSummary[] | undefined, answer: unknown) {
  return partition(current, checks, personalGrants.byWorkspace(answer));
}

const me = { workspaceId: "me", role: "owner", kind: "personal", connectionRemovalPending: false } as WorkspaceSummary;
const member = { ...me, workspaceId: "member", kind: "team", role: "member" } as WorkspaceSummary;
const team = { ...member, workspaceId: "team", role: "owner" } as WorkspaceSummary;
const live = [me, member, team];
const row = { grantId: "g", workspaceId: "member", clientId: "app", isMine: true, isMachine: false, status: "active", scopes: ["read"] };
const full = { complete: true, grants: [row] };

test("no owner-wide subscription remains, and removal replaces the previous snapshot", () => {
  const lists = personalLists(live, live, full);
  expect(lists.get("member")).toEqual([row]);
  expect(lists.get("me")).toEqual([]);
  const queries = perWorkspaceQueries(live, true, new Set(lists.keys()));
  expect(Object.keys(queries).filter(k => k.startsWith("grants:"))).toEqual([]);
  expect(personalLists(live, live, { complete: true, grants: [] }).get("member")).toEqual([]);
});

test("unknown or pending removals and changed identities retain retry-capable reads", () => {
  for (const checks of [undefined, [{ ...me, connectionRemovalPending: true }, member],
    [{ ...me, connectionRemovalPending: undefined }, member], [me, me], [{ ...me, pinned: true }]]) {
    expect(personalLists(live, checks, full).size).toBe(0);
  }
  expect(personalLists([me], live, full).get("member")).toBeUndefined();
  expect(personalLists(live, [me], full).has("team")).toBe(false);
});

test("reject partial, duplicate and foreign rows and strip unknown fields", () => {
  for (const answer of [undefined, { ...full, complete: false }, { ...full, grants: [row, row] },
    { ...full, grants: [{ ...row, isMine: false }] }, { ...full, grants: [{ ...row, isMachine: undefined }] }]) {
    expect(personalLists(live, live, answer).size).toBe(0);
  }
  expect(personalLists(live, live, { ...full, grants: [{ ...row, extra: true }] }).get("member")).toEqual([row]);
});

test("an incomplete workspace cannot hide or invalidate another workspace's grants", () => {
  const partial = { ...full, complete: false, missingWorkspaces: ["me"] };
  expect(personalGrants.read(partial)).toBeUndefined();
  expect([...personalLists(live, live, partial)]).toEqual([["member", [row]], ["team", []]]);
  for (const missingWorkspaces of [[], [42], ["member"]]) {
    expect(personalLists(live, live, { ...partial, missingWorkspaces }).size).toBe(0);
  }
});

test("an owner's own app on a shared workspace stays visible without listing the other members' apps", () => {
  const mine = { ...row, workspaceId: team.workspaceId };
  const lists = personalLists(live, live, { complete: true, grants: [mine] });
  expect(lists.get("team")).toEqual([mine]);
  expect(lists.get("member")).toEqual([]);
  expect(perWorkspaceQueries(live, true, new Set(lists.keys()))).not.toHaveProperty("grants:team");
});

test("one queued removal only resubscribes its own workspace when the server knows which", () => {
  const proof = [{ ...me, connectionRemovalPending: true, removalWorkspaces: [member.workspaceId] }, member, team];
  const lists = personalLists(live, proof, full);
  expect([...lists.keys()]).toEqual(["me", "team"]);
  const queries = perWorkspaceQueries(live, true, new Set(lists.keys()));
  expect(Object.keys(queries).filter(k => k.startsWith("grants:"))).toEqual(["grants:member"]);
  expect(personalLists(live, [{ ...proof[0]!, removalWorkspaces: [] }, member, team], full).size).toBe(0);
});

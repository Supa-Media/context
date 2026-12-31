import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { addMember, asUser, createWorkspace, gatewayPost, seedStorageBinding } from "../fixtures.helpers";
import { ACCESS_A, ACCESS_B, bodyOf, twoConnectedTenants } from "./fixtures.helpers";

const approval = "ad".repeat(32);
const serverId = "a393b270-2015-41b4-86a8-28d8ced6ca54";
const otherMac = serverId.replace(/^a/, "b");
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

/** A shared workspace with notes: a bucket, a tree row, and its texts in its object. */
async function setup() {
  const { t, alice, bob, aliceWs } = await twoConnectedTenants();
  const workspaceId = await createWorkspace(t, alice, "move-example", { kind: "shared", displayName: "Example" });
  await seedStorageBinding(t, { workspaceId, boundBy: alice, bucket: "cloud" });
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1, backfilledAt: 2 });
    await ctx.db.insert("nodes", { workspaceId, path: "a.md", name: "a.md", kind: "file", observedAt: 1 });
  });
  const { accessToken: console_ } = await asUser(t, alice).action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: aliceWs });
  const ask = async (body: Record<string, unknown>) =>
    (await bodyOf(await gatewayPost(t, "/gateway/workspaces/layout", { expectedWorkspaceId: workspaceId, approval, ...body }))).layout;
  const approve = (move: string, extra = {}) => ask({ hosting: "approve", move, accessToken: console_, ...extra });
  const toMac = (extra = {}) => ask({ hosting: "local", move: "mac", accessToken: ACCESS_A, serverId, ...extra });
  const toCloud = (extra = {}) => ask({ hosting: "cloud", move: "cloud", accessToken: ACCESS_A, serverId, ...extra });
  const row = async () => (await t.run((ctx) => ctx.db.get(workspaceId)))!;
  const opens = async () => (await t.query(internal.functions.storage.getBindingRow, { workspaceId })) !== null;
  return { t, alice, bob, aliceWs, workspaceId, ask, approve, toMac, toCloud, row, opens, console_ };
}
const moved = { ok: true, name: "Example", slug: "move-example" };

test("a workspace with notes moves to the Mac on one approval, its cloud copy closed and whole", async () => {
  const { t, workspaceId, ask, approve, toMac, row, opens } = await setup();
  expect(await ask({ hosting: "check", move: "mac", accessToken: ACCESS_A })).toMatchObject(moved);
  expect(await approve("mac")).toMatchObject(moved);
  expect(await opens()).toBe(true); // Nothing changes until the Mac switches.
  expect(await toMac()).toMatchObject(moved);
  expect(await row()).toMatchObject({ localServerHash: expect.any(String), localSince: expect.any(Number) });
  expect((await row()).localServerHash).not.toBe(serverId);
  expect((await row()).localApproval).toBeUndefined();
  expect(await opens()).toBe(false);
  // Nothing was deleted: the binding, the tree and the object's record are all still there.
  const kept = await t.run(async (ctx) => [
    await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).first(),
    await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).first(),
    await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).first(),
  ]);
  expect(kept.every((found) => found !== null)).toBe(true);
  // A lost reply asks again and hears the same; another Mac does not.
  expect(await toMac()).toMatchObject(moved);
  expect(await toMac({ serverId: otherMac })).toMatchObject({ ok: false });
});

test("it comes back only from the Mac that holds it, and its bucket copy is brought up to date", async () => {
  const { t, approve, toMac, toCloud, row, opens } = await setup();
  await approve("mac");
  await toMac();
  expect(await toCloud()).toMatchObject({ ok: false }); // Not approved.
  expect(await approve("cloud")).toMatchObject(moved);
  expect(await toCloud({ serverId: otherMac })).toMatchObject({ ok: false });
  expect(await opens()).toBe(false);
  expect(await toCloud()).toMatchObject(moved);
  expect((await row()).localServerHash).toBeUndefined();
  expect(await opens()).toBe(true);
  expect(await toCloud()).toMatchObject(moved);
  expect(await toCloud({ serverId: otherMac })).toMatchObject({ ok: false });
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.filter((job) => job.name.includes("repairRecent")).map((job) => job.args[0])).toEqual([
    expect.objectContaining({ only: "move-example", apply: true }),
  ]);
  // And it can go again.
  expect(await approve("mac")).toMatchObject(moved);
  expect(await toMac()).toMatchObject(moved);
});

test("an approval goes one way, once, for five minutes, and never pairs an empty workspace", async () => {
  const { t, workspaceId, ask, approve, toMac, toCloud, row } = await setup();
  expect(await toMac()).toMatchObject({ ok: false });
  await approve("mac");
  expect(await toCloud()).toMatchObject({ ok: false });
  expect(await toMac({ approval: "bb".repeat(32) })).toMatchObject({ ok: false });
  // The pairing of an empty workspace never takes one with notes, approved or not.
  expect(await ask({ hosting: "local", accessToken: ACCESS_A, serverId })).toMatchObject({ ok: false });
  const pending = (await row()).localApproval!;
  await t.run((ctx) => ctx.db.patch(workspaceId, { localApproval: { ...pending, expiresAt: 1 } }));
  expect(await toMac()).toMatchObject({ ok: false });
  expect((await row()).localServerHash).toBeUndefined();
});

test("only the primary owner can move it, each step from its own client", async () => {
  const { t, workspaceId, alice, bob, aliceWs, ask, approve, toMac, console_, row } = await setup();
  // The Mac cannot approve itself and the console cannot switch.
  expect(await approve("mac", { accessToken: ACCESS_A })).toBeNull();
  await approve("mac");
  expect(await toMac({ accessToken: console_ })).toBeNull();
  // A stranger learns nothing; a member, an editor and a co-owner are refused with the owner's approval pending.
  expect(await toMac({ accessToken: ACCESS_B })).toBeNull();
  await addMember(t, workspaceId, bob, "editor");
  expect(await toMac({ accessToken: ACCESS_B })).toBeNull();
  const member = await t.run((ctx) => ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", bob)).unique());
  await t.run((ctx) => ctx.db.patch(member!._id, { role: "owner" }));
  expect(await toMac({ accessToken: ACCESS_B })).toMatchObject({ ok: false });
  expect(await ask({ hosting: "check", move: "mac", accessToken: ACCESS_B })).toMatchObject({ ok: false });
  // Handed over after approving: the old owner's approval is nobody's.
  await t.run((ctx) => ctx.db.patch(workspaceId, { ownerUserId: bob }));
  expect(await toMac()).toMatchObject({ ok: false });
  expect(await toMac({ accessToken: ACCESS_B })).toMatchObject({ ok: false });
  await t.run((ctx) => ctx.db.patch(workspaceId, { ownerUserId: alice }));
  // Another workspace of the same person's: their own, which never moves.
  expect(await approve("mac", { expectedWorkspaceId: aliceWs })).toMatchObject({ ok: false });
  expect((await row()).localServerHash).toBeUndefined();
});

test.each(["home", "backfill", "website"] as const)("says why a workspace cannot go yet: %s", async (why) => {
  const { t, workspaceId, alice, ask, approve } = await setup();
  await t.run(async (ctx) => {
    const home = (await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())!;
    if (why === "home") await ctx.db.patch(home._id, { home: "dual" });
    if (why === "backfill") await ctx.db.patch(home._id, { backfilledAt: undefined });
    if (why === "website") await ctx.db.insert("websiteStates", { workspaceId, state: "enabled", enabledBy: alice, updatedAt: 1 } as never);
  });
  for (const answer of [await approve("mac"), await ask({ hosting: "check", move: "mac", accessToken: ACCESS_A })]) {
    expect(answer).toMatchObject({ ok: false, message: expect.stringMatching(why === "website" ? /website/ : /set up/) });
  }
});

test("a workspace that was never in the cloud says so instead of moving into nothing", async () => {
  const { t, workspaceId, approve, row } = await setup();
  await t.run(async (ctx) => {
    const home = (await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())!;
    await ctx.db.delete(home._id);
    await ctx.db.patch(workspaceId, { localServerHash: "x" });
  });
  expect(await approve("cloud")).toMatchObject({ ok: false, message: expect.stringMatching(/only ever been on your Mac/) });
  expect((await row()).localServerHash).toBe("x");
});

test("bad shapes are refused before anything is read", async () => {
  const { ask } = await setup();
  for (const body of [
    { hosting: "local", move: "cloud", serverId }, { hosting: "cloud", move: "mac", serverId }, { hosting: "cloud", serverId },
    { hosting: "check" }, { hosting: "local", move: "elsewhere", serverId }, { hosting: "cloud", move: "cloud", serverId: "no" },
  ]) expect(await ask({ accessToken: ACCESS_A, ...body })).toBeNull();
});

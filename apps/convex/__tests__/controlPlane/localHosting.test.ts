import { expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { MANAGED_R2_ACCOUNT_ID_ENV_VAR } from "../../functions/lib/managedStorage";
import { addMember, asUser, createWorkspace, gatewayPost, seedStorageBinding } from "../fixtures.helpers";
import { ACCESS_A, ACCESS_B, bodyOf, twoConnectedTenants } from "./fixtures.helpers";

const approval = "ad".repeat(32);
const serverId = "a393b270-2015-41b4-86a8-28d8ced6ca54";

async function setup(displayName = "Example") {
  const { t, alice, bob, aliceWs } = await twoConnectedTenants();
  const workspaceId = await createWorkspace(t, alice, "local-example", { kind: "shared", displayName });
  const owner = asUser(t, alice);
  const { accessToken } = await owner.action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: aliceWs });
  const ask = async (body: Record<string, unknown>) =>
    (await bodyOf(await gatewayPost(t, "/gateway/workspaces/layout", { expectedWorkspaceId: workspaceId, approval, ...body }))).layout;
  const approve = (extra = {}) => ask({ hosting: "approve", accessToken, ...extra });
  const link = (extra = {}) => ask({ hosting: "local", accessToken: ACCESS_A, serverId, ...extra });
  const session = async () => (await bodyOf(await gatewayPost(t, "/gateway/session", { accessToken: ACCESS_A }))).session;
  return { t, workspaceId, alice, bob, aliceWs, owner, approve, link, session, accessToken };
}

test("a display name with a tab produces usable Mac metadata on activation and retry", async () => {
  const { approve, link } = await setup("Local\tExample");
  for (const request of [approve, link, approve, link]) {
    expect(await request()).toMatchObject({ ok: true, name: "Local Example" });
  }
});

test("one console approval pairs the existing workspace, never creating a cloud binding or exposing the device", async () => {
  const { t, workspaceId, owner, approve, link, session } = await setup();
  const success = { ok: true, workspaceId, name: "Example", slug: "local-example" };
  await session(); // A warm grant cache must observe the hosting change.
  expect(await approve()).toEqual(success);
  expect(await link({ approval: "bb".repeat(32) })).toMatchObject({ ok: false });
  expect(await link()).toEqual(success);
  expect(await approve()).toEqual(success);
  expect(await link()).toEqual(success);
  expect(await link({ serverId: serverId.replace(/^a/, "b") })).toMatchObject({ ok: false });
  const summary = await owner.query(api.functions.workspaces.getWorkspace, { workspaceId });
  expect(summary).toMatchObject({ hosting: "local" });
  const list = await owner.query(api.functions.workspaces.listMyWorkspaces, {});
  const grant = await session();
  for (const rows of [list, (grant as { workspaces: unknown[] }).workspaces]) {
    expect(rows).toContainEqual(expect.objectContaining({ workspaceId, hosting: "local" }));
    expect(JSON.stringify(rows)).not.toContain(serverId);
  }
  vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
  await expect(owner.mutation(api.functions.billing.startFreeManaged, { workspaceId })).rejects.toThrow();
  expect(await t.query(internal.functions.managedProvisioning.provisioningStanding, { workspaceId })).toBeNull();
  expect(await t.run((ctx) => ctx.db.query("storageBindings").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).first())).toBeNull();
});

test("an OAuth client cannot approve itself or spend another person's approval", async () => {
  const { t, workspaceId, bob, approve, link, aliceWs } = await setup();
  expect(await approve({ accessToken: ACCESS_A })).toBeNull();
  expect(await approve({ expectedWorkspaceId: aliceWs })).toMatchObject({ ok: false });
  expect(await link()).toMatchObject({ ok: false });
  expect(await approve()).toMatchObject({ ok: true });
  expect(await link({ accessToken: ACCESS_B })).toBeNull();
  await addMember(t, workspaceId, bob, "owner");
  expect(await link({ accessToken: ACCESS_B })).toMatchObject({ ok: false });
  await t.run(ctx => ctx.db.patch(workspaceId, { ownerUserId: bob }));
  expect(await link({ accessToken: ACCESS_B })).toMatchObject({ ok: false });
  expect(await link()).toMatchObject({ ok: false });
});

test.each(["binding", "object", "plan", "note"] as const)("a competing %s after approval prevents the local claim", async (kind) => {
  const { t, workspaceId, alice, approve, link } = await setup();
  expect(await approve()).toMatchObject({ ok: true });
  if (kind === "note") await t.run(ctx => ctx.db.insert("nodes", { workspaceId, path: "a.md", name: "a.md", kind: "file", observedAt: 1 }));
  if (kind === "binding") await seedStorageBinding(t, { workspaceId, boundBy: alice, bucket: "cloud" });
  if (kind === "object") await t.run(ctx => ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1 }));
  if (kind === "plan") await t.run(ctx => ctx.db.insert("workspacePlans", {
    workspaceId, managedStorage: true, fastSearch: false, status: "none", managedProvisioning: "running", createdAt: 1, updatedAt: 1,
  }));
  expect(await link()).toMatchObject({ ok: false });
});


test("only native OAuth can spend a current approval, and pairing consumes it", async () => {
  const { t, workspaceId, approve, link, accessToken } = await setup();
  expect(await approve()).toMatchObject({ ok: true });
  expect(await link({ accessToken })).toBeNull();
  expect(await link({ serverId: "bad" })).toBeNull();
  await t.run(async ctx => {
    const pending = (await ctx.db.get(workspaceId))!.localApproval!;
    expect(pending.digest).not.toBe(approval);
    expect(pending.expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    await ctx.db.patch(workspaceId, { localApproval: { ...pending, expiresAt: 1 } });
  });
  expect(await link()).toMatchObject({ ok: false });
  expect(await approve()).toMatchObject({ ok: true });
  expect(await link()).toMatchObject({ ok: true });
  expect((await t.run(ctx => ctx.db.get(workspaceId)))!.localApproval).toBeUndefined();
});

test("a pending object switch excludes local pairing and can finish after a retry", async () => {
  const { t, workspaceId, approve, link } = await setup();
  expect(await approve()).toMatchObject({ ok: true });
  const rows = internal.functions.workspaceObjectsRows;
  const reserve = () => t.mutation(rows.recordHome, { workspaceId, home: "bucket", now: 1, reserve: true });
  expect(await reserve()).toBeNull();
  expect(await link()).toMatchObject({ ok: false });
  expect(await t.query(rows.homeOf, { workspaceId })).toBe("bucket");
  expect(await reserve()).toBeNull();
  await t.mutation(rows.recordHome, { workspaceId, home: "dual", now: 2 });
  expect(await reserve()).toBe("HOME_CHANGED");
  expect(await t.query(rows.homeOf, { workspaceId })).toBe("dual");
});

test("an object switch stops before contacting the object once local pairing wins", async () => {
  const { t, workspaceId, approve, link } = await setup();
  expect(await approve()).toMatchObject({ ok: true });
  expect(await link()).toMatchObject({ ok: true });
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  const fetch = vi.fn().mockRejectedValue(new Error("unexpected object call"));
  vi.stubGlobal("fetch", fetch);
  expect(await t.action(internal.functions.workspaceObjects.setHome, { workspaceId, home: "dual" }))
    .toEqual({ ok: false, reason: "LOCAL_HOSTING" });
  expect(fetch).not.toHaveBeenCalled();
  expect(await t.query(internal.functions.workspaceObjectsRows.recordFor, { workspaceId })).toBeNull();
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { MANAGED_R2_ACCOUNT_ID_ENV_VAR } from "../../functions/lib/managedStorage";
import { api, internal } from "../../_generated/api";
import { bornOnObject } from "../../functions/lib/noteIds/born";
import { STORAGE_MOVER_ORIGIN_ENV_VAR } from "../../functions/lib/storageMover";
import { renameSteps } from "../../functions/lib/accessHandOff/rename";
import { reachOf } from "../../functions/lib/accessObjects/expected";
import { hashToken } from "../../functions/lib/crypto";
import { addMember, asUser, createWorkspace, gatewayPost, seedStorageBinding } from "../fixtures.helpers";
import { ACCESS_A, ACCESS_B, bodyOf, registerClient, seedConnectedClient, token, twoConnectedTenants } from "./fixtures.helpers";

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

test("a workspace with notes moves to the computer on one approval, its cloud copy closed and whole", async () => {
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

test("every sign-in is told where it lives, on each switch: the people's own objects and the workspace's", async () => {
  const { t, alice, bob, aliceWs, workspaceId, approve, toMac, toCloud } = await setup();
  await addMember(t, workspaceId, bob, "editor");
  await t.run(async (ctx) => {
    const own = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    await ctx.db.patch(own!._id, { access: "object" });
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: aliceWs, home: "bucket", since: 0, personAccess: "object" });
  });
  const told = () => t.run(async (ctx) => {
    const reach = (await ctx.db.query("accessObjectOutbox").collect()).filter((entry) => entry.workspaceId === aliceWs && entry.tables.includes("reach"));
    const [job] = (await ctx.db.query("accessTakeAways").collect()).filter((entry) => entry.workspaceId === workspaceId);
    const [step] = job === undefined ? [] : await renameSteps(ctx, job);
    const row = (await reachOf(ctx, alice, 1)).rows.find((entry) => entry.workspaceId === workspaceId);
    for (const entry of reach) await ctx.db.delete(entry._id);
    if (job !== undefined) await ctx.db.delete(job._id);
    return { sent: reach.length, object: step?.scope === "workspace" ? step.puts : undefined, row: row?.hosting };
  });
  await told();
  await approve("mac");
  await toMac();
  expect(await told()).toEqual({ sent: 1, object: { rows: [], workspace: { slug: "move-example", kind: "shared", hosting: "local" } }, row: "local" });
  await approve("cloud");
  await toCloud();
  expect(await told()).toEqual({ sent: 1, object: { rows: [], workspace: { slug: "move-example", kind: "shared" } }, row: undefined });
});

test("it comes back only from the computer that holds it", async () => {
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
  // The links and pins its moves left behind are taken up now, not at the next half hour.
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.some(({ name }) => name.includes("repairWorkspace"))).toBe(true);
  expect(await toCloud()).toMatchObject(moved);
  expect(await toCloud({ serverId: otherMac })).toMatchObject({ ok: false });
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
  await approve("mac");
  const pending = (await row()).localApproval!;
  await t.run((ctx) => ctx.db.patch(workspaceId, { localApproval: { ...pending, expiresAt: 1 } }));
  expect(await toMac()).toMatchObject({ ok: false });
  expect((await row()).localServerHash).toBeUndefined();
});

test("a switch the computer heard refused never lands late, either way", async () => {
  const { approve, toMac, toCloud, row } = await setup();
  const retry = { approval: "00".repeat(32) };
  await approve("mac");
  // The first call is still on its way when the Mac asks again and is told no.
  expect(await toMac(retry)).toMatchObject({ ok: false, message: "Approve the move again in the app." });
  expect(await toMac()).toMatchObject({ ok: false });
  expect((await row()).localServerHash).toBeUndefined();

  await approve("mac");
  expect(await toMac()).toMatchObject(moved);
  await approve("cloud");
  // Another Mac's refusal is not this one's answer.
  expect(await toCloud({ ...retry, serverId: otherMac })).toMatchObject({ ok: false });
  expect((await row()).localApproval).toBeDefined();
  expect(await toCloud(retry)).toMatchObject({ ok: false });
  expect(await toCloud()).toMatchObject({ ok: false });
  expect((await row()).localServerHash).toBeDefined();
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

describe("a workspace born on its computer", () => {
  /** On the Mac, with nothing in Context Cloud but its name. `made` plays the jobs that make its storage, step by step. */
  async function born() {
    const at = await setup();
    const { t, alice, ask, workspaceId, approve, toCloud, opens } = at;
    vi.useFakeTimers({ toFake: ["setTimeout"] }); // Scheduled, never run: the test plays the jobs.
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
    const find = async (ctx: MutationCtx) => ({
      binding: await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique(),
      home: await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique(),
      plan: await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique(),
    });
    await t.run(async (ctx) => {
      const { binding, home } = await find(ctx as MutationCtx);
      await ctx.db.delete(binding!._id);
      await ctx.db.delete(home!._id);
      // It never had a row here either.
      for (const node of await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect()) await ctx.db.delete(node._id);
      await ctx.db.patch(workspaceId, { localServerHash: await hashToken(serverId), localSince: 1 });
    });
    const room = (extra = {}) => ask({ hosting: "room", move: "cloud", accessToken: ACCESS_A, serverId, notes: 3, ...extra });
    const check = (notes: number) => ask({ hosting: "check", move: "cloud", accessToken: ACCESS_A, notes });
    const jobs = async (name: string) => (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((job) => job.name.includes(name)).length;
    // What the job that made the bucket says at its end, through the code that says it.
    const bind = async () => { await t.mutation(internal.functions.managedProvisioning.completeManagedProvisioning, {
      workspaceId, actorUserId: alice, endpoint: "https://managed.example.invalid", bucket: "new", accessKeyId: "AKIAFAKE", encryptedSecretAccessKey: "v2:fake", newManagedBucket: true,
    }); };
    const plan = (fields: Partial<Doc<"workspacePlans">>) => t.run(async (ctx) => ctx.db.patch((await find(ctx as MutationCtx)).plan!._id, fields));
    const status = (value: "unverified" | "connected" | "error") => t.run(async (ctx) => ctx.db.patch((await find(ctx as MutationCtx)).binding!._id, { status: value }));
    const home = (fields: Partial<Doc<"workspaceObjectHomes">>) => t.run(async (ctx) => {
      const found = (await find(ctx as MutationCtx)).home;
      if (found) await ctx.db.patch(found._id, fields);
      else await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "dual", since: 1, ...fields });
    });
    const settingUp = async () => (await t.query(internal.functions.storage.getBindingRow, { workspaceId, settingUp: true })) !== null;
    return { ...at, room, check, jobs, bind, plan, status, home, settingUp, approve, toCloud, opens };
  }

  test("gets the free storage every new workspace gets, and switches only once all of it is there", async () => {
    const { t, room, check, jobs, bind, status, home, settingUp, approve, toCloud, opens, row, workspaceId } = await born();
    expect(await check(3)).toMatchObject({ ...moved, people: 0 });
    expect(await approve("cloud")).toMatchObject({ ok: false, message: expect.stringMatching(/isn't ready yet/) });
    expect((await row()).localCloudAt).toBeUndefined(); // Looking at the plan makes nothing.
    expect(await room({ start: true })).toMatchObject({ ...moved, ready: false });
    expect(await room({ start: true })).toMatchObject({ ready: false });
    expect(await jobs("provisionManagedStorage")).toBe(1);
    expect(await t.query(internal.functions.managedProvisioning.provisioningStanding, { workspaceId })).not.toBeNull();
    await bind();
    await status("unverified");
    // Only the jobs that make it may open it. The gateway, the members and every other reader still find nothing.
    expect([await opens(), await settingUp()]).toEqual([false, true]);
    await home({ home: "object", backfilledAt: 2, access: "dual", moveLeaseUntil: Date.now() + 60_000 });
    expect(await room()).toMatchObject({ ready: false });
    // Named as the home from its first storage: not ready until the run that opens it says so, whatever came earlier.
    await home({ access: "object" });
    await status("connected");
    expect(await room()).toMatchObject({ ready: false });
    expect(await approve("cloud")).toMatchObject({ ok: false });
    await status("unverified");
    await home({ access: "object", moveLeaseUntil: undefined, moveNote: "done", moveTriedAt: 3 });
    expect(await room()).toMatchObject({ ready: false }); // Its own key has not answered yet.
    expect(await approve("cloud")).toMatchObject({ ok: false });
    await status("connected");
    expect(await room()).toMatchObject({ ready: true });
    await home({ moveNote: "done_texts" }); // What a run said on 2027-01-01, kept on the workspaces it opened.
    expect(await room()).toMatchObject({ ready: true });
    expect(await opens()).toBe(false);
    expect((await row()).localServerHash).toBeDefined();
    expect(await approve("cloud")).toMatchObject(moved);
    expect(await toCloud()).toMatchObject(moved);
    expect(await opens()).toBe(true);
    const after = await row();
    expect([after.localServerHash, after.localCloudAt]).toEqual([undefined, undefined]);
    const plan = await t.run((ctx) => ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
    expect(plan).toMatchObject({ freeManaged: true, status: "none" }); // Nothing was bought.
  });

  test("a failure while it is made is said, leaves it on the computer, and begins again only when the person does", async () => {
    const { room, jobs, plan, bind, status, home, opens, row } = await born();
    await room({ start: true });
    await plan({ managedProvisioning: "failed" });
    expect(await room()).toMatchObject({ ok: false, message: expect.stringMatching(/stays on your computer/) });
    expect(await jobs("provisionManagedStorage")).toBe(1);
    expect(await room({ start: true })).toMatchObject({ ready: false });
    expect(await jobs("provisionManagedStorage")).toBe(2);
    await bind();
    await status("error");
    expect(await room()).toMatchObject({ ok: false });
    expect(await room({ start: true })).toMatchObject({ ready: false });
    expect(await jobs("verifyStorageBinding")).toBe(2); // The one the binding asked for, and this press.
    await status("connected");
    await home({ home: "object", backfilledAt: 2, moveTriedAt: 5, moveNote: "failed_error" });
    expect(await room()).toMatchObject({ ok: false });
    const before = await jobs("workspaceObjectsMove");
    expect(await room({ start: true })).toMatchObject({ ready: false });
    expect(await jobs("workspaceObjectsMove")).toBe(before + 1);
    expect(await opens()).toBe(false);
    expect((await row()).localServerHash).toBeDefined();
  });

  test("one too big for the free plan, or where there is no free storage, is told so and nothing is made", async () => {
    const { room, check, jobs, row } = await born();
    for (const answer of [await check(1_001), await room({ notes: 1_001, start: true })]) {
      expect(answer).toMatchObject({ ok: false, message: expect.stringMatching(/holds 1,000 notes, and this workspace has 1,001/) });
    }
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "");
    for (const answer of [await check(3), await room({ start: true })]) expect(answer).toMatchObject({ ok: false });
    expect(await jobs("provisionManagedStorage")).toBe(0);
    expect((await row()).localCloudAt).toBeUndefined();
  });

  test("nobody else can have its storage made", async () => {
    const { t, bob, workspaceId, room, jobs, console_ } = await born();
    expect(await room({ serverId: otherMac, start: true })).toMatchObject({ ok: false });
    expect(await room({ accessToken: console_, start: true })).toBeNull();
    expect(await room({ accessToken: ACCESS_B, start: true })).toBeNull();
    await addMember(t, workspaceId, bob, "owner");
    expect(await room({ accessToken: ACCESS_B, start: true })).toMatchObject({ ok: false });
    expect(await room({ move: "mac", start: true })).toBeNull();
    expect(await room({ notes: -1 })).toBeNull();
    expect(await jobs("provisionManagedStorage")).toBe(0);
  });

  test("only the jobs that make storage say they are making it", () => {
    const root = join(__dirname, "../../functions");
    const saying = (readdirSync(root, { recursive: true }) as string[]).filter((file) => file.endsWith(".ts") && readFileSync(join(root, file), "utf8").includes("settingUp: true"));
    expect(saying.sort()).toEqual(["lib/managedEncryptionFns/walk.ts", "lib/managedEncryptionFns/walkMover.ts", "provisioning.ts"]);
  });

  test("its new storage names its object as the home only once its owner asked for it", async () => {
    const { t, workspaceId, room, bind, jobs } = await born();
    vi.stubEnv(STORAGE_MOVER_ORIGIN_ENV_VAR, "https://gateway.invalid");
    expect(await t.run((ctx) => bornOnObject(ctx as MutationCtx, workspaceId, 1))).toBe(false);
    await room({ start: true });
    const before = await jobs("workspaceObjectsMove");
    await bind();
    const home = await t.run((ctx) => ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
    expect(home?.home).toBe("object");
    expect(await jobs("workspaceObjectsMove")).toBe(before + 1);
  });

  test("storage nobody asked to have made is refused, and any found there stays shut even to the jobs", async () => {
    const { t, alice, workspaceId, bind, settingUp } = await born();
    await expect(bind()).rejects.toThrow(/LOCAL_HOSTING/);
    await seedStorageBinding(t, { workspaceId, boundBy: alice, bucket: "new" });
    expect(await settingUp()).toBe(false);
  });
});

test("bad shapes are refused before anything is read", async () => {
  const { ask } = await setup();
  for (const body of [
    { hosting: "local", move: "cloud", serverId }, { hosting: "cloud", move: "mac", serverId }, { hosting: "cloud", serverId },
    { hosting: "check" }, { hosting: "local", move: "elsewhere", serverId }, { hosting: "cloud", move: "cloud", serverId: "no" },
  ]) expect(await ask({ accessToken: ACCESS_A, ...body })).toBeNull();
});

test("while a computer holds the notes only that computer opens the storage behind them, and only its owner on the desktop app", async () => {
  const { t, alice, bob, aliceWs, workspaceId, approve, toMac, opens } = await setup();
  await addMember(t, workspaceId, bob, "editor");
  await registerClient(t, "mcp_mac", { clientName: "Context on Test computer", redirectUris: ["http://127.0.0.1/context-hook/callback"], softwareId: "lc.context.desktop", scope: "context:write context:private" });
  const shell = async (userId: typeof alice, label: string) => {
    const accessToken = token(label);
    await seedConnectedClient(t, { workspaceId: userId === alice ? aliceWs : workspaceId, userId, clientId: "mcp_mac", accessToken, scopes: ["context:read", "context:write", "context:private"] });
    return accessToken;
  };
  const [mine, theirs] = [await shell(alice, "mac_owner"), await shell(bob, "mac_editor")];
  const binding = async (accessToken: string, movingBackFrom?: string) =>
    (await bodyOf(await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: workspaceId, ...(movingBackFrom ? { movingBackFrom } : {}) }))).binding;
  // In the cloud nobody asks as a Mac, and asking is no way round anything.
  expect(await binding(mine)).toMatchObject({ bucket: "cloud" });
  expect(await binding(theirs, serverId)).toBeNull();
  await approve("mac");
  await toMac();
  expect(await binding(mine)).toBeNull();
  expect(await binding(mine, otherMac)).toBeNull();
  expect(await binding(theirs, serverId)).toBeNull();
  // The owner's other clients cannot, even one that knew which Mac it is.
  expect(await binding(ACCESS_A, serverId)).toBeNull();
  expect(await opens()).toBe(false);
  expect(await binding(mine, serverId)).toMatchObject({ bucket: "cloud", workspaceId });
});

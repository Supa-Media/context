/**
 * The computers lent to group chats before lending ended (SUPA-367, Seyi, 2026-12-24): nothing lends one any more, its
 * owner takes it back, and it stops when its owner leaves the chat, revokes it, or its workspace is deleted
 * (`docs/decisions/app-and-console/one-kind-of-bot.md`). Every value here is fake, and the repository is public.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { machinesLentTo } from "../functions/texMachineChats";
import {
  type TestConvex,
  addMember,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  gatewayPost,
  setupTest,
} from "./fixtures.helpers";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const GRANT = `tmg_${"x".repeat(40)}`;

async function json(response: Response): Promise<Record<string, unknown>> {
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

/** A machine row, as a claim or a register would leave it: active, owned by `ownerId`, in `workspaceId`. */
async function insertMachine(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  ownerId: Id<"users">,
  name = "a-laptop",
): Promise<Id<"texMachines">> {
  const hashedGrant = await hashToken(`${GRANT}-${name}-${ownerId}-${workspaceId}`);
  return await t.run((ctx) =>
    ctx.db.insert("texMachines", {
      workspaceId,
      ownerId,
      name,
      os: "macos",
      publicKey: "A".repeat(43),
      hashedGrant,
      status: "active",
      createdAt: Date.now(),
    }),
  );
}

/** A group chat with these people in it, as `textGroups` holds one. */
async function insertChat(t: TestConvex, groupKey: string, homeUsers: Id<"users">[]): Promise<void> {
  await t.run((ctx) => ctx.db.insert("textGroups", { groupKey, homeUsers, lastSeenAt: 1 }));
}

async function setHomeUsers(t: TestConvex, groupKey: string, homeUsers: Id<"users">[]): Promise<void> {
  await t.run(async (ctx) => {
    const chat = await ctx.db
      .query("textGroups")
      .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
      .unique();
    await ctx.db.patch(chat!._id, { homeUsers });
  });
}

/** A computer lent to a chat, as the row was left from before lending ended: nothing writes one any more. */
async function lent(t: TestConvex, machineId: Id<"texMachines">, groupKey = KEY_A) {
  await t.run(async (ctx) => {
    const { workspaceId, ownerId } = (await ctx.db.get(machineId))!;
    await ctx.db.insert("texMachineChats", { groupKey, machineId, workspaceId, ownerId, createdAt: 1 });
  });
}

async function detach(t: TestConvex, userId: Id<"users">, machineId: Id<"texMachines">, groupKey = KEY_A) {
  return await t.mutation(internal.functions.texMachineChats.detachTexMachineFromChat, { userId, machineId, groupKey });
}

/** The chat's machines as one of its people asks for them (its first person, unless `as` names someone). */
async function listed(t: TestConvex, groupKey = KEY_A, as?: string) {
  const userId =
    as ??
    (await t.run(async (ctx) => (await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).unique())?.homeUsers?.[0] ?? "none"));
  return await t.run(async (ctx) => await machinesLentTo(ctx, userId, groupKey));
}

/** A live group chat grant for `userId` in the chat `groupKey`, on `workspaceId`; the hash of its token. */
async function groupGrant(t: TestConvex, userId: Id<"users">, workspaceId: Id<"workspaces">, groupKey = KEY_A, label = "g") {
  const accessToken = `cat_machines_${label}_${"0".repeat(24)}`;
  const hashedAccessToken = await hashToken(accessToken);
  await t.run(async (ctx) => {
    const registered = await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", "context_texts_group")).unique();
    if (registered === null) {
      await ctx.db.insert("oauthClients", {
        clientId: "context_texts_group",
        clientName: "Context (group texts)",
        redirectUris: [],
        hashedClientSecret: null,
        tokenEndpointAuthMethod: "none",
        grantTypes: [],
        responseTypes: [],
        createdAt: Date.now(),
      });
    }
    const chat = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).unique();
    // A group grant resolves only while its chat is bound to the grant's workspace (`liveGrants.ts` `groupStillShares`).
    await ctx.db.patch(chat!._id, { workspaceId });
    await ctx.db.insert("oauthGrants", {
      workspaceId,
      userId,
      clientId: "context_texts_group",
      scopes: ["context:read", "context:write"],
      hashedAccessToken,
      hashedRefreshToken: `refresh_machines_${label}`,
      accessTokenExpiresAt: Date.now() + 60_000,
      status: "active",
      createdAt: Date.now(),
      texGroup: { groupId: chat!._id, coViewerIds: [], meterWorkspaceId: workspaceId },
    });
  });
  return hashedAccessToken;
}

async function attachmentRows(t: TestConvex, machineId?: Id<"texMachines">) {
  return await t.run(async (ctx) => {
    if (machineId === undefined) return await ctx.db.query("texMachineChats").collect();
    return await ctx.db
      .query("texMachineChats")
      .withIndex("by_machine", (q) => q.eq("machineId", machineId))
      .collect();
  });
}

/**
 * Alice owns a personal workspace and a shared one, and her chat with bob and carol. Bob is an editor of the shared
 * workspace and owns a computer in it; alice is that workspace's owner, but not the computer's.
 */
async function aChat() {
  const t = setupTest();
  const alice = await createUser(t, "alice@example.invalid");
  const bob = await createUser(t, "bob@example.invalid");
  const carol = await createUser(t, "carol@example.invalid");
  const alfa = await createWorkspace(t, alice, "alfa", { displayName: "Alice" });
  const team = await createWorkspace(t, alice, "household", { displayName: "Household", kind: "shared" });
  await addMember(t, team, bob, "editor", alice);
  await insertChat(t, KEY_A, [alice, bob, carol]);
  const aliceMachine = await insertMachine(t, alfa, alice);
  const bobMachine = await insertMachine(t, team, bob, "bob-desk");
  return { t, alice, bob, carol, alfa, team, aliceMachine, bobMachine };
}

describe("detaching a machine from a chat", () => {
  test("only the owner detaches, and a second detach finds nothing", async () => {
    const { t, alice, bob, aliceMachine } = await aChat();
    await lent(t, aliceMachine);

    expect(errorCode(await captureError(() => detach(t, bob, aliceMachine)))).toBe("MACHINE_NOT_FOUND");
    expect(await listed(t)).toHaveLength(1);

    expect(await detach(t, alice, aliceMachine)).toEqual({ detached: true });
    expect(await listed(t)).toEqual([]);
    expect(await detach(t, alice, aliceMachine)).toEqual({ detached: false });
  });

  test("detaching from one chat leaves the machine's attachment to another chat", async () => {
    const { t, alice, bob, carol, alfa, aliceMachine } = await aChat();
    await insertChat(t, KEY_B, [alice, bob, carol]);
    await lent(t, aliceMachine, KEY_A);
    await lent(t, aliceMachine, KEY_B);

    expect(await detach(t, alice, aliceMachine, KEY_A)).toEqual({ detached: true });
    expect(await listed(t, KEY_A)).toEqual([]);
    expect(await listed(t, KEY_B)).toEqual([{ machineId: aliceMachine, workspaceId: alfa, ownerId: alice }]);
  });
});

describe("listing a chat's machines", () => {
  test("a mail-only device is not listed", async () => {
    const { t, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    await t.run((ctx) => ctx.db.patch(aliceMachine, { mailOnly: true }));
    expect(await listed(t)).toEqual([]);
  });

  test("an unknown chat lists nothing", async () => {
    const { t } = await aChat();
    expect(await listed(t, "d".repeat(64))).toEqual([]);
    expect(await listed(t, "not-a-key")).toEqual([]);
  });

  test("a revoked machine is not listed, and revoking it deletes its attachments", async () => {
    const { t, alice, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    const revoked = await gatewayPost(t, "/gateway/machines/revoke", { machineId: aliceMachine, userId: alice });
    expect(revoked.status).toBe(200);

    expect(await listed(t)).toEqual([]);
    expect(await attachmentRows(t, aliceMachine)).toHaveLength(0);
  });

  test("an owner who leaves the chat stops lending her computer, and her attachment waits for her return", async () => {
    const { t, alice, bob, carol, aliceMachine } = await aChat();
    await lent(t, aliceMachine);

    await setHomeUsers(t, KEY_A, [bob, carol]);
    expect(await listed(t)).toEqual([]);
    expect(await attachmentRows(t, aliceMachine)).toHaveLength(1);

    await setHomeUsers(t, KEY_A, [alice, bob, carol]);
    expect(await listed(t)).toHaveLength(1);
  });

  test("the workspace's deletion takes its machines' attachments with it", async () => {
    const { t, team, bob } = await aChat();
    const teamMachine = await insertMachine(t, team, bob, "household-desk");
    await lent(t, teamMachine);
    expect(await attachmentRows(t, teamMachine)).toHaveLength(1);

    const { finalizeWorkspaceDeletion } = await import("../functions/lib/account/finalizeWorkspaceDeletion");
    await t.run(async (ctx) => await finalizeWorkspaceDeletion(ctx, team));
    expect(await attachmentRows(t)).toHaveLength(0);
  });
});

describe("the gateway's chat routes", () => {
  test("what was lent is listed for a run already going, and taking it back answers with the function's shape", async () => {
    const { t, alice, alfa, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    const forChat = await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: await groupGrant(t, alice, alfa), started: true });
    expect(forChat.status).toBe(200);
    expect(await json(forChat)).toEqual({ machines: [{ machineId: aliceMachine, workspaceId: alfa, ownerId: alice }] });
    const detached = await gatewayPost(t, "/gateway/machines/chat/detach", { userId: alice, machineId: aliceMachine, groupKey: KEY_A });
    expect(await json(detached)).toEqual({ detached: true });
    expect(await attachmentRows(t)).toHaveLength(0);
  });

  test("a malformed id is the same 404 as an unknown one, a missing field is a bad request, and no grant lists nothing", async () => {
    const { t, alice, aliceMachine } = await aChat();
    for (const ids of [{ userId: alice, machineId: "not-a-machine" }, { userId: "not-a-user", machineId: aliceMachine }]) {
      const refused = await gatewayPost(t, "/gateway/machines/chat/detach", { ...ids, groupKey: KEY_A });
      expect(refused.status).toBe(404);
      expect((await json(refused)).code).toBe("MACHINE_NOT_FOUND");
    }
    expect((await gatewayPost(t, "/gateway/machines/chat/detach", { userId: alice, machineId: aliceMachine })).status).toBe(400);
    const nothing = await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: await hashToken("cat_nobody_000000000000000000"), started: true });
    expect(await json(nothing)).toEqual({ machines: [] });
    expect((await gatewayPost(t, "/gateway/machines/for-chat", {})).status).toBe(400);
    // The old body, a key and a person, is refused: the chat comes from the grant alone.
    expect((await gatewayPost(t, "/gateway/machines/for-chat", { userId: alice, groupKey: KEY_A })).status).toBe(400);
  });
});

describe("a chat's key is an address, never a credential (Patrick, 2026-11-30)", () => {
  test("someone with a valid key who is not one of the chat's people gets no machines", async () => {
    const { t, alice, alfa, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    const dave = await createUser(t, "dave@example.invalid");
    expect(await listed(t, KEY_A, dave)).toEqual([]);
    const daveHome = await createWorkspace(t, dave, "dave-home", { displayName: "Dave" });
    const asDave = await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: await groupGrant(t, dave, daveHome, KEY_A, "dave"), started: true });
    expect(await json(asDave)).toEqual({ machines: [] });
    expect(await listed(t, KEY_A, "not-a-user")).toEqual([]);
    expect(await listed(t, KEY_A, alice)).toEqual([{ machineId: aliceMachine, workspaceId: alfa, ownerId: alice }]);
  });
});

describe("the gateway's for-chat route takes the chat from the grant (Patrick, 2026-11-30)", () => {
  test("a grant for another chat lists that chat's machines, never this one's, whatever the body says", async () => {
    const { t, alice, alfa, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    await insertChat(t, KEY_B, [alice]);
    const other = await groupGrant(t, alice, alfa, KEY_B, "other");
    const answer = await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: other, started: true, groupKey: KEY_A, userId: alice });
    expect(await json(answer)).toEqual({ machines: [] });
    const own = await groupGrant(t, alice, alfa, KEY_A, "own");
    expect(await json(await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: own, started: true }))).toEqual({
      machines: [{ machineId: aliceMachine, workspaceId: alfa, ownerId: alice }],
    });
  });

  test("a 1:1 texting grant, a revoked grant or an expired one lists nothing", async () => {
    const { t, alice, alfa, aliceMachine } = await aChat();
    await lent(t, aliceMachine);
    const hash = await groupGrant(t, alice, alfa, KEY_A, "dead");
    const set = (patch: Record<string, unknown>) =>
      t.run(async (ctx) => {
        const grant = await ctx.db.query("oauthGrants").withIndex("by_access_token", (q) => q.eq("hashedAccessToken", hash)).unique();
        await ctx.db.patch(grant!._id, patch);
      });
    const ask = async () => await json(await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken: hash, started: true }));
    expect(await ask()).toEqual({ machines: [{ machineId: aliceMachine, workspaceId: alfa, ownerId: alice }] });
    await set({ clientId: "context_texts" });
    expect(await ask()).toEqual({ machines: [] });
    await set({ clientId: "context_texts_group", status: "revoked" });
    expect(await ask()).toEqual({ machines: [] });
    await set({ status: "active", accessTokenExpiresAt: Date.now() - 1 });
    expect(await ask()).toEqual({ machines: [] });
  });
});

/**
 * A group chat's work never starts on a person's computer (SUPA-367, Seyi, 2026-12-24).
 * `docs/decisions/app-and-console/one-kind-of-bot.md`. Every value here is fake, and the repository is public.
 *
 * Sabotage: drop the `started` check in `texMachinesForGrant` and "nobody in the chat reaches it" fails.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

const KEY = "a".repeat(64);

async function json(response: Response): Promise<Record<string, unknown>> {
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

/** Alice and bob share a chat and a workspace; alice has a computer. Each holds their own live grant for the chat. */
async function aChat() {
  const t = setupTest();
  const alice = await createUser(t, "alice@example.invalid");
  const bob = await createUser(t, "bob@example.invalid");
  const home = await createWorkspace(t, alice, "alfa", { displayName: "Alice" });
  const team = await createWorkspace(t, alice, "household", { displayName: "Household", kind: "shared" });
  await addMember(t, team, bob, "editor", alice);
  const machineId = await t.run(async (ctx) => {
    await ctx.db.insert("oauthClients", {
      clientId: "context_texts_group",
      clientName: "Context (group texts)",
      redirectUris: [],
      hashedClientSecret: null,
      tokenEndpointAuthMethod: "none",
      grantTypes: [],
      responseTypes: [],
      createdAt: 1,
    });
    await ctx.db.insert("textGroups", { groupKey: KEY, homeUsers: [alice, bob], lastSeenAt: 1, workspaceId: team });
    return await ctx.db.insert("texMachines", {
      workspaceId: home,
      ownerId: alice,
      name: "a-laptop",
      os: "macos",
      publicKey: "A".repeat(43),
      hashedGrant: "b".repeat(64),
      status: "active",
      createdAt: 1,
    });
  });
  const grant = async (userId: Id<"users">, label: string) => {
    const hashedAccessToken = await hashToken(`cat_lending_${label}_${"0".repeat(24)}`);
    await t.run(async (ctx) => {
      const chat = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", KEY)).unique();
      await ctx.db.insert("oauthGrants", {
        workspaceId: team,
        userId,
        clientId: "context_texts_group",
        scopes: ["context:read", "context:write"],
        hashedAccessToken,
        hashedRefreshToken: `refresh_lending_${label}`,
        accessTokenExpiresAt: Date.now() + 60_000,
        status: "active",
        createdAt: 1,
        texGroup: { groupId: chat!._id, coViewerIds: [], meterWorkspaceId: team },
      });
    });
    return hashedAccessToken;
  };
  const asAlice = await grant(alice, "alice");
  const asBob = await grant(bob, "bob");
  const lend = () => gatewayPost(t, "/gateway/machines/chat/attach", { userId: alice, machineId, groupKey: KEY });
  // A row from before lending ended.
  await t.run((ctx) => ctx.db.insert("texMachineChats", { groupKey: KEY, machineId, workspaceId: home, ownerId: alice, createdAt: 1 }));
  const list = async (hashedAccessToken: string, more: Record<string, unknown> = {}) =>
    (await json(await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken, ...more }))).machines;
  const rows = () => t.run((ctx) => ctx.db.query("texMachineChats").collect());
  return { t, alice, asAlice, asBob, lend, list, rows, machineId, lent: [{ machineId, workspaceId: home, ownerId: alice }] };
}

describe("lending a computer to a group chat, now it has ended", () => {
  test("there is no way to lend one, and what was lent stays a row nobody in the chat reaches", async () => {
    const { asAlice, asBob, lend, list, rows } = await aChat();
    expect((await lend()).status).toBe(404);
    expect(await list(asAlice)).toEqual([]);
    expect(await list(asBob)).toEqual([]);
    expect(await rows()).toHaveLength(1);
  });

  test("a run already going there can still be found, and only by a grant that could have started it", async () => {
    const { asBob, list, lent } = await aChat();
    expect(await list(asBob, { started: true })).toEqual(lent);
    // Anything but `true` is the strict answer, and a dead grant gets nothing either way.
    expect(await list(asBob, { started: "true" })).toEqual([]);
    expect(await list(await hashToken("cat_nobody_000000000000000000"), { started: true })).toEqual([]);
  });

  test("its owner can still take it back", async () => {
    const { t, alice, rows, machineId } = await aChat();
    const back = await gatewayPost(t, "/gateway/machines/chat/detach", { userId: alice, machineId, groupKey: KEY });
    expect(await json(back)).toEqual({ detached: true });
    expect(await rows()).toHaveLength(0);
  });
});

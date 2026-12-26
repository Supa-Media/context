/**
 * `tex.no-group-lending` (SUPA-367, Seyi, 2026-12-24): a group chat's work never starts on a person's computer.
 * `docs/decisions/app-and-console/one-kind-of-bot.md`. Every value here is fake, and the repository is public.
 *
 * Sabotage: drop the asker's check in `machinesLentTo` and "the person asking" fails; drop the owner's and "the
 * computer's owner" fails; drop the check in `attachMachineToChat` and "lending is refused" fails.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

const KEY = "a".repeat(64);
const FLAG = "tex.no-group-lending";

async function json(response: Response): Promise<Record<string, unknown>> {
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

/** The flag's row: a mode, and the people listed when the mode is `people`. */
async function setFlag(t: TestConvex, by: Id<"users">, mode: "off" | "people" | "everyone", people: Id<"users">[] = []): Promise<void> {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("featureFlags").collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("featureFlagPeople").collect()) await ctx.db.delete(row._id);
    await ctx.db.insert("featureFlags", { flagId: FLAG, mode, updatedAt: 1, updatedBy: by });
    for (const userId of people) await ctx.db.insert("featureFlagPeople", { flagId: FLAG, userId, addedAt: 1, addedBy: by });
  });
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
  const list = async (hashedAccessToken: string, more: Record<string, unknown> = {}) =>
    (await json(await gatewayPost(t, "/gateway/machines/for-chat", { hashedAccessToken, ...more }))).machines;
  const rows = () => t.run((ctx) => ctx.db.query("texMachineChats").collect());
  return { t, alice, bob, asAlice, asBob, lend, list, rows, machineId, lent: [{ machineId, workspaceId: home, ownerId: alice }] };
}

describe("lending a computer to a group chat, once it has ended", () => {
  test("with the flag off, lending and listing work as they did", async () => {
    const { t, alice, asAlice, asBob, lend, list, lent } = await aChat();
    // No row at all, for people who are not staff.
    expect((await lend()).status).toBe(200);
    expect(await list(asAlice)).toEqual(lent);
    expect(await list(asBob)).toEqual(lent);
    // And the console's off switch.
    await setFlag(t, alice, "off");
    expect(await list(asAlice)).toEqual(lent);
    expect((await lend()).status).toBe(200);
  });

  test("on for everyone: lending is refused, and what was lent is reached by nobody", async () => {
    const { t, alice, asAlice, asBob, lend, list, rows } = await aChat();
    await lend();
    await setFlag(t, alice, "everyone");
    expect(await list(asAlice)).toEqual([]);
    expect(await list(asBob)).toEqual([]);
    const refused = await lend();
    expect(refused.status).toBe(410);
    expect((await json(refused)).code).toBe("LENDING_OFF");
    expect(await rows()).toHaveLength(1);
  });

  test("on for the computer's owner only: nobody in the chat reaches it", async () => {
    const { t, alice, asAlice, asBob, lend, list } = await aChat();
    await lend();
    await setFlag(t, alice, "people", [alice]);
    expect(await list(asAlice)).toEqual([]);
    expect(await list(asBob)).toEqual([]);
    expect((await lend()).status).toBe(410);
  });

  test("on for the person asking only: their asks reach no lent computer, the owner's still do", async () => {
    const { t, alice, bob, asAlice, asBob, lend, list, lent } = await aChat();
    await lend();
    await setFlag(t, alice, "people", [bob]);
    expect(await list(asBob)).toEqual([]);
    expect(await list(asAlice)).toEqual(lent);
  });

  test("a run already going there can still be found, and only by a grant that could have started it", async () => {
    const { t, alice, asBob, lend, list, lent } = await aChat();
    await lend();
    await setFlag(t, alice, "everyone");
    expect(await list(asBob, { started: true })).toEqual(lent);
    // Anything but `true` is the strict answer, and a dead grant gets nothing either way.
    expect(await list(asBob, { started: "true" })).toEqual([]);
    expect(await list(await hashToken("cat_nobody_000000000000000000"), { started: true })).toEqual([]);
  });

  test("the rows stay: turning the flag off brings the lending back, and an owner can still take a computer back", async () => {
    const { t, alice, asBob, lend, list, lent, rows, machineId } = await aChat();
    await lend();
    await setFlag(t, alice, "everyone");
    await setFlag(t, alice, "off");
    expect(await list(asBob)).toEqual(lent);
    await setFlag(t, alice, "everyone");
    const back = await gatewayPost(t, "/gateway/machines/chat/detach", { userId: alice, machineId, groupKey: KEY });
    expect(await json(back)).toEqual({ detached: true });
    expect(await rows()).toHaveLength(0);
  });
});

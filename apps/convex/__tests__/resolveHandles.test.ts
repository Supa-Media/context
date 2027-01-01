/**
 * Whose handles the gateway may turn into people for a share (`functions/gatewayHandles.ts`, `/gateway/privacy`): an
 * owner anybody's, an editor only those of the workspace's own members, a member nobody's.
 *
 * Sabotage, confirmed to fail here: answer an editor as an owner.
 */

import { describe, expect, test } from "vitest";
import { addMember, createUser, gatewayPost } from "./fixtures.helpers";
import { ACCESS_A, CLIENT_A_SIBLING, bodyOf, seedConnectedClient, token, twoConnectedTenants } from "./controlPlane/fixtures.helpers";

describe("the gateway's resolveHandles op", () => {
  test("an owner gets the handles answered; an editor only those of the workspace's own members; a member is refused", async () => {
    const { t, alice, aliceWs } = await twoConnectedTenants();
    const carol = await createUser(t, "carol@example.invalid");
    await t.run(async (ctx) => {
      await ctx.db.insert("names", { name: "carol", kind: "user", userId: carol, claimedBy: carol, claimedAt: Date.now() });
    });
    const editor = await createUser(t, "editor@example.invalid");
    await addMember(t, aliceWs, editor, "editor", alice);
    const ACCESS_EDITOR = token("tenant_a_editor");
    await seedConnectedClient(t, { workspaceId: aliceWs, userId: editor, clientId: CLIENT_A_SIBLING, accessToken: ACCESS_EDITOR });
    const reader = await createUser(t, "reader@example.invalid");
    await addMember(t, aliceWs, reader, "member", alice);
    await t.run(async (ctx) => {
      await ctx.db.insert("names", { name: "reader", kind: "user", userId: reader, claimedBy: reader, claimedAt: Date.now() });
    });

    const handles = ["@carol", "@nobody-holds-this"];
    expect(
      await bodyOf(await gatewayPost(t, "/gateway/privacy", { accessToken: ACCESS_A, expectedWorkspaceId: aliceWs, op: "resolveHandles", handles })),
    ).toEqual({
      ok: true,
      resolved: [
        { handle: "@carol", grantee: { kind: "user", id: carol } },
        { handle: "@nobody-holds-this", grantee: null },
      ],
    });
    expect(
      await bodyOf(await gatewayPost(t, "/gateway/privacy", { accessToken: ACCESS_EDITOR, expectedWorkspaceId: aliceWs, op: "resolveHandles", handles })),
    ).toEqual({ ok: true, resolved: handles.map((handle) => ({ handle, grantee: null })) });
    // Who is in the workspace an editor can list already, and may put in a group chat (SUPA-292).
    expect(
      await bodyOf(await gatewayPost(t, "/gateway/privacy", { accessToken: ACCESS_EDITOR, expectedWorkspaceId: aliceWs, op: "resolveHandles", handles: ["@reader", "@carol"] })),
    ).toEqual({ ok: true, resolved: [{ handle: "@reader", grantee: { kind: "user", id: reader } }, { handle: "@carol", grantee: null }] });
    const ACCESS_READER = token("tenant_a_reader");
    await seedConnectedClient(t, { workspaceId: aliceWs, userId: reader, clientId: CLIENT_A_SIBLING, accessToken: ACCESS_READER });
    expect(
      await bodyOf(await gatewayPost(t, "/gateway/privacy", { accessToken: ACCESS_READER, expectedWorkspaceId: aliceWs, op: "resolveHandles", handles: ["@reader"] })),
    ).toEqual({ ok: false });
  });
});

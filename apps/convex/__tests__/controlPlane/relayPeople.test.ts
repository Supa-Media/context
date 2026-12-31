/** The live relay is told whose each grant is (`userId`), so the workspace can say who is named on a note: only for a
 * client that reads as its person, never one of Context's own background clients, which hold none of their names. */
import { expect, test } from "vitest";
import { gatewayPost } from "../fixtures.helpers";
import { bodyOf, CLIENT_A, twoConnectedTenants } from "./fixtures.helpers";

test("a background client's grant names nobody", async () => {
  const { t, alice, aliceWs, grantA } = await twoConnectedTenants();
  const told = async () => (await bodyOf(await gatewayPost(t, "/gateway/sessions/by-grant", { expectedWorkspaceId: aliceWs, grantIds: [grantA] }))).sessions;
  expect(await told()).toEqual([expect.objectContaining({ grantId: grantA, userId: alice })]);
  await t.run(async (ctx) => {
    await ctx.db.patch(grantA, { clientId: "context_dreams" });
    const client = await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", CLIENT_A)).unique();
    if (client !== null) await ctx.db.patch(client._id, { clientId: "context_dreams" });
  });
  expect(await told()).toEqual([{ grantId: grantA, workspaceId: aliceWs, scopes: ["context:read", "context:write"], role: "owner", kind: "personal" }]);
});

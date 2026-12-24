import { describe, expect, test } from "vitest";
import { createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import type { Id } from "../_generated/dataModel";

/**
 * `/gateway/grant-reader` (`functions/lib/gatewayRoutes/grantReader.ts`, `functions/grantReader.ts`): who a
 * session's own access token belongs to, for the workspace object that judges their grant
 * (`apps/mcp/src/workspaceStore/grantView.js`). Proves: a live token names its person, their confirmed addresses,
 * whether they have blocked anybody and who, whether they are the reserved reviewer, and whether the workspace asked about
 * exists; only the app's own client's token names anybody; a dead, revoked or unknown token
 * names nobody; a body with no token is a 400; and the route takes nothing but the token, so nobody's facts can be
 * asked for by id.
 *
 * Sabotage record (each broken by hand, the named test failed, then restored):
 *  - `blocks: blocked.size > 0` → `blocks: false` → "a reader who blocked somebody says so, and names who".
 *  - `blocked: [...blocked].sort()` → `blocked: []` → the same test (SUPA-93 step 2: the object applies the block rule).
 *  - `grant === null ||` removed from the first check → "a dead, revoked or unknown token names nobody" (it throws).
 *  - `|| grant.clientId !== CONSOLE_CLIENT_ID` removed → "only the app's own client's token names its person".
 */

type T = ReturnType<typeof setupTest>;

const TOKEN = "cat_fake-grant-reader-access-token-0001";

async function grantFor(t: T, userId: Id<"users">, workspaceId: Id<"workspaces">, accessToken: string, status: "active" | "revoked" = "active", expiresIn = 3_600_000, clientId = "context_console") {
  await t.run(async (ctx) => {
    const known = await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).unique();
    if (known === null) await ctx.db.insert("oauthClients", { clientId, clientName: "Fake client", redirectUris: [], hashedClientSecret: null, createdAt: 1 } as never);
  });
  await t.run(async (ctx) =>
    ctx.db.insert("oauthGrants", {
      workspaceId,
      userId,
      clientId,
      scopes: ["context:read"],
      hashedRefreshToken: await hashToken(`${accessToken}-refresh`),
      hashedAccessToken: await hashToken(accessToken),
      accessTokenExpiresAt: Date.now() + expiresIn,
      status,
      createdAt: Date.now(),
    }),
  );
}

const readerOf = async (t: T, body: Record<string, unknown>) => {
  const response = await gatewayPost(t, "/gateway/grant-reader", body);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

describe("who reads through a grant", () => {
  test("a live token names its person and their confirmed address, with no blocks", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await grantFor(t, ada, home, TOKEN);
    const answer = await readerOf(t, { accessToken: TOKEN, workspaceId: home });
    expect(answer.status).toBe(200);
    expect(answer.body.reader).toMatchObject({ userId: ada, blocks: false, blocked: [], reviewer: false, workspace: true });
    expect((answer.body.reader as { emails: string[] }).emails).toContain("ada@example.invalid");
  });

  test("a reader who blocked somebody says so, and names who", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const bo = await createUser(t, "bo@example.invalid");
    const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await grantFor(t, ada, home, TOKEN);
    await t.run(async (ctx) => {
      const { insertBlock } = await import("../functions/lib/blocks");
      await insertBlock(ctx, ada, bo);
    });
    expect((await readerOf(t, { accessToken: TOKEN, workspaceId: home })).body.reader).toMatchObject({ userId: ada, blocks: true, blocked: [bo] });
  });

  test("a dead, revoked or unknown token names nobody", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await grantFor(t, ada, home, "cat_fake-revoked-token-0001", "revoked");
    await grantFor(t, ada, home, "cat_fake-expired-token-0001", "active", -60_000);
    for (const accessToken of ["cat_fake-revoked-token-0001", "cat_fake-expired-token-0001", "cat_fake-never-issued-0001"]) {
      expect(await readerOf(t, { accessToken, workspaceId: home })).toEqual({ status: 200, body: { reader: null } });
    }
  });

  test("only the app's own client's token names its person: an AI client's never does", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await grantFor(t, ada, home, "cat_fake-ai-client-token-0001", "active", 3_600_000, "mcp_client_fake_ai");
    expect(await readerOf(t, { accessToken: "cat_fake-ai-client-token-0001", workspaceId: home })).toEqual({ status: 200, body: { reader: null } });
  });

  test("a workspace id that names nothing says so, and a malformed one too", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await grantFor(t, ada, home, TOKEN);
    expect((await readerOf(t, { accessToken: TOKEN, workspaceId: "not-a-workspace-id" })).body.reader).toMatchObject({ workspace: false });
    await t.run(async (ctx) => ctx.db.delete(home));
    // The grant's own workspace is gone, so the token names nobody at all.
    expect((await readerOf(t, { accessToken: TOKEN, workspaceId: home })).body.reader).toBeNull();
  });

  test("a body with no token is refused, and an id in the body is not a way to ask", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    expect((await readerOf(t, {})).status).toBe(400);
    expect((await readerOf(t, { accessToken: TOKEN })).status).toBe(400);
    expect((await readerOf(t, { userId: ada, workspaceId: "x" })).status).toBe(400);
  });
});

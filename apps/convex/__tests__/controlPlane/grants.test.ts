import { describe, expect, test } from "vitest";
import { sessionSaid, switchPerson } from "../tokenSession.helpers";
import { hashToken } from "../../functions/lib/crypto";
import {
  addMember,
  createWorkspace,
  gatewayPost,
  type TestConvex,
} from "../fixtures.helpers";
import {
  token,
  ACCESS_A,
  REFRESH_A,
  ACCESS_A_SIBLING,
  CLIENT_A,
  CLIENT_A_SIBLING,
  twoConnectedTenants,
  danglingWorkspaceId,
  removeMembership,
  bodyOf,
} from "./fixtures.helpers";

/* 7. /gateway/grants/create                                                  */
/* -------------------------------------------------------------------------- */

describe("/gateway/grants/create", () => {
  const FRESH_ACCESS = token("freshly_minted");
  const FRESH_REFRESH = `crt_freshly_minted_${"0".repeat(16)}`;

  /** Both on their objects, which is who a grant is made for. */
  async function switchedTenants() {
    const world = await twoConnectedTenants();
    await switchPerson(world.t, world.aliceWs);
    await switchPerson(world.t, world.bobWs);
    return world;
  }

  async function create(
    t: TestConvex,
    overrides: Record<string, unknown> = {},
  ): Promise<Response> {
    return await gatewayPost(t, "/gateway/grants/create", {
      clientId: CLIENT_A,
      scopes: ["context:read", "context:write"],
      hashedRefreshToken: await hashToken(FRESH_REFRESH),
      hashedAccessToken: await hashToken(FRESH_ACCESS),
      accessTokenExpiresAt: Date.now() + 3_600_000,
      ...overrides,
    });
  }

  test("a grant created here resolves immediately", async () => {
    const { t, alice, aliceWs } = await switchedTenants();
    const created = await bodyOf(
      await create(t, { workspaceId: aliceWs, userId: alice }),
    );
    expect(typeof created.grantId).toBe("string");

    const session = await bodyOf(
      await sessionSaid(t, { accessToken: FRESH_ACCESS }),
    );
    expect((session.session as { grantId: string }).grantId).toBe(created.grantId);
    expect((session.session as { defaultWorkspaceId: string }).defaultWorkspaceId).toBe(
      aliceWs,
    );
  });

  test("re-checks membership: a code can outlive the moment it was issued", async () => {
    const { t, alice, bob } = await switchedTenants();
    // Somebody else's, so leaving it is all that refuses her: her own workspace and object stay.
    const sharedWs = await createWorkspace(t, bob, "shared-room", { kind: "shared" });
    await addMember(t, sharedWs, alice, "editor", bob);
    await removeMembership(t, sharedWs, alice);

    const response = await create(t, { workspaceId: sharedWs, userId: alice });
    expect(response.status).toBe(400);
    expect(
      await bodyOf(
        await sessionSaid(t, { accessToken: FRESH_ACCESS }),
      ),
    ).toEqual({ session: null });
  });

  test("refuses a workspace the user never belonged to, and a workspace id that is not one", async () => {
    const { t, alice, bobWs } = await switchedTenants();
    const dangling = await danglingWorkspaceId(t);
    for (const workspaceId of [bobWs, dangling, "not-an-id", ""]) {
      const response = await create(t, { workspaceId, userId: alice });
      expect(response.status, `${workspaceId} was accepted`).toBe(400);
    }
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("oauthGrants")
          .withIndex("by_access_token", (q) => q.eq("hashedAccessToken", undefined))
          .collect(),
      ),
    ).toEqual([]);
  });

  test("refuses a client nobody registered, and a token that is not a hash", async () => {
    const { t, alice, aliceWs } = await switchedTenants();
    expect(
      (await create(t, { workspaceId: aliceWs, userId: alice, clientId: "ghost" }))
        .status,
    ).toBe(400);
    for (const bad of ["", "not-a-hash", "A".repeat(64), "a".repeat(63)]) {
      expect(
        (
          await create(t, {
            workspaceId: aliceWs,
            userId: alice,
            hashedRefreshToken: bad,
          })
        ).status,
        `${bad} was accepted as a refresh hash`,
      ).toBe(400);
      expect(
        (
          await create(t, {
            workspaceId: aliceWs,
            userId: alice,
            hashedAccessToken: bad,
          })
        ).status,
        `${bad} was accepted as an access hash`,
      ).toBe(400);
    }
  });

  test("a grant cannot be created without an access token to resolve it by", async () => {
    const { t, alice, aliceWs } = await switchedTenants();
    const response = await gatewayPost(t, "/gateway/grants/create", {
      workspaceId: aliceWs,
      userId: alice,
      clientId: CLIENT_A,
      scopes: ["context:read"],
      hashedRefreshToken: await hashToken(FRESH_REFRESH),
    });
    expect(response.status).toBe(400);
  });
});

/* -------------------------------------------------------------------------- */
/* 9. /gateway/grants/revoke                                                  */
/* -------------------------------------------------------------------------- */

describe("/gateway/grants/revoke", () => {
  test("revokes exactly one client and leaves its siblings working", async () => {
    const { t, grantA, grantASibling } = await twoConnectedTenants();
    const body = await bodyOf(
      await gatewayPost(t, "/gateway/grants/revoke", {
        token: ACCESS_A_SIBLING,
        tokenType: "access",
        clientId: CLIENT_A_SIBLING,
      }),
    );
    expect(body).toEqual({ revoked: true });

    expect((await t.run((ctx) => ctx.db.get(grantASibling)))?.status).toBe("revoked");
    expect((await t.run((ctx) => ctx.db.get(grantA)))?.status).toBe("active");
    expect(
      (await bodyOf(await sessionSaid(t, { accessToken: ACCESS_A })))
        .session,
    ).not.toBeNull();
  });

  test("revokes by refresh token too", async () => {
    const { t, grantA } = await twoConnectedTenants();
    expect(
      await bodyOf(
        await gatewayPost(t, "/gateway/grants/revoke", {
          token: REFRESH_A,
          tokenType: "refresh",
          clientId: CLIENT_A,
        }),
      ),
    ).toEqual({ revoked: true });
    expect((await t.run((ctx) => ctx.db.get(grantA)))?.status).toBe("revoked");
  });

  test("a client may not revoke somebody else's grant", async () => {
    const { t, grantA } = await twoConnectedTenants();
    expect(
      await bodyOf(
        await gatewayPost(t, "/gateway/grants/revoke", {
          token: ACCESS_A,
          tokenType: "access",
          clientId: CLIENT_A_SIBLING,
        }),
      ),
    ).toEqual({ revoked: false });
    expect((await t.run((ctx) => ctx.db.get(grantA)))?.status).toBe("active");
  });

  test("an unknown token still answers 200, as RFC 7009 requires", async () => {
    const { t } = await twoConnectedTenants();
    const response = await gatewayPost(t, "/gateway/grants/revoke", {
      token: "not-a-token",
      tokenType: "access",
      clientId: CLIENT_A,
    });
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ revoked: false });
  });

  test("revoking twice is not an error, and is not a second event", async () => {
    const { t } = await twoConnectedTenants();
    const revoke = () =>
      gatewayPost(t, "/gateway/grants/revoke", {
        token: ACCESS_A,
        tokenType: "access",
        clientId: CLIENT_A,
      });
    expect(await bodyOf(await revoke())).toEqual({ revoked: true });
    expect(await bodyOf(await revoke())).toEqual({ revoked: false });

    const events = await t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(events.filter((e) => e.action === "grant.revoked")).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */

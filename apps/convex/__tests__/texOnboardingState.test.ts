import { describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { createUser, createWorkspace, gatewayPost, responseFingerprint, seedGoogleConnection, setupTest } from "./fixtures.helpers";

/**
 * A PERSON'S OWN ONBOARDING STATE, FOR THEIR OWN TEX (`functions/texOnboarding.ts` `stateForOwner`, route
 * `/gateway/tex-onboarding-state`). Tex's Nudge is given the person's life rung and catalog marks each turn (capability
 * ladder, design B2a). Only the owner of their personal workspace reads it, the mail-health rule (`clearOwner`):
 * another person, a shared workspace, a narrow grant or a dead token all get the same null.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-01):
 *   `clearOwner` without its `personalWorkspaceOf` check → "another person's token, a shared workspace, …" fails.
 */

vi.setConfig({ testTimeout: 20_000 });

const MCP_CLIENT = "mcp_client_onboarding_state";
const OWNER_SCOPES = ["context:read", "context:write", "context:private"];
const HOUR = 60 * 60 * 1000;
type T = ReturnType<typeof setupTest>;
type State = { rung: string | null; has: Record<string, boolean> } | null;

async function person(t: T, slug: string) {
  const userId = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  return { userId, workspaceId };
}

async function grant(t: T, workspaceId: Id<"workspaces">, userId: Id<"users">, scopes = OWNER_SCOPES) {
  const accessToken = `cat_onboardstate_${Math.random().toString(16).slice(2)}${"0".repeat(16)}`;
  const hashedAccessToken = await hashToken(accessToken);
  await t.run(async (ctx) => {
    const known = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", MCP_CLIENT))
      .unique();
    if (known === null) {
      await ctx.db.insert("oauthClients", {
        clientId: MCP_CLIENT,
        clientName: "Mail health test client",
        redirectUris: [],
        hashedClientSecret: null,
        tokenEndpointAuthMethod: "none",
        grantTypes: [],
        responseTypes: [],
        createdAt: Date.now(),
      });
    }
    await ctx.db.insert("oauthGrants", {
      workspaceId,
      userId,
      clientId: MCP_CLIENT,
      scopes,
      hashedAccessToken,
      hashedRefreshToken: `refresh_${hashedAccessToken}`,
      accessTokenExpiresAt: Date.now() + HOUR,
      status: "active",
      createdAt: Date.now(),
    });
  });
  return accessToken;
}


async function readState(t: T, accessToken: string, workspaceId: string): Promise<State> {
  const response = await gatewayPost(t, "/gateway/tex-onboarding-state", { accessToken, expectedWorkspaceId: workspaceId });
  expect(response.status).toBe(200);
  return ((await response.json()) as { state: State }).state;
}

describe("a person's own onboarding state", () => {
  test("the owner reads their own life rung and catalog marks", async () => {
    const t = setupTest();
    const ada = await person(t, "ada");
    await seedGoogleConnection(t, { workspaceId: ada.workspaceId, boundBy: ada.userId, address: "ada@example.invalid" });
    const state = await readState(t, await grant(t, ada.workspaceId, ada.userId), ada.workspaceId);
    expect(state).not.toBeNull();
    expect(["a", "b", "c", "d"]).toContain(state!.rung);
    expect(state!.has.email).toBe(true);
    expect(state!.has.connectors).toBe(false);
    expect(Object.keys(state!.has).sort()).toEqual(["calendar", "checkins", "connectors", "email", "habit", "knows_context", "logins"]);
  });

  test("another person's token, a shared workspace, a narrow grant and a dead token all read the same null", async () => {
    const t = setupTest();
    const ada = await person(t, "ada");
    const eve = await person(t, "eve");
    const shared = await createWorkspace(t, ada.userId, "team-ada", { kind: "shared" });
    const answers = await Promise.all([
      gatewayPost(t, "/gateway/tex-onboarding-state", { accessToken: await grant(t, eve.workspaceId, eve.userId), expectedWorkspaceId: ada.workspaceId }),
      gatewayPost(t, "/gateway/tex-onboarding-state", { accessToken: await grant(t, shared, ada.userId), expectedWorkspaceId: shared }),
      gatewayPost(t, "/gateway/tex-onboarding-state", { accessToken: await grant(t, ada.workspaceId, ada.userId, ["context:read"]), expectedWorkspaceId: ada.workspaceId }),
      gatewayPost(t, "/gateway/tex-onboarding-state", { accessToken: "cat_not_a_live_token_0000000000000000", expectedWorkspaceId: ada.workspaceId }),
    ]);
    const prints = await Promise.all(answers.map(responseFingerprint));
    expect(new Set(prints).size).toBe(1);
    expect(prints[0]).toContain('"state":null');
  });
});

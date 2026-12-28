import { describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { AI_APP_GRANTS_MAX, aiAppConnected } from "../functions/lib/aiAppConnected";
import { DESKTOP_SOFTWARE_ID } from "../functions/lib/machineGrant";
import { addMember, createUser, createWorkspace, gatewayPost, responseFingerprint, seedGoogleConnection, seedGrant, setupTest } from "./fixtures.helpers";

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
 *
 * `lib/aiAppConnected.ts`, the same way (2026-12-27):
 *   a filled read answered as no → "couldn't tell: …" fails.
 *   an ended connection counted, or the desktop app counted → "no: Context's own clients, …" fails.
 *   only the clients after Context's own read → "yes: one on either side …" fails.
 */

vi.setConfig({ testTimeout: 20_000 });

const MCP_CLIENT = "mcp_client_onboarding_state";
const OWNER_SCOPES = ["context:read", "context:write", "context:private"];
const HOUR = 60 * 60 * 1000;
type T = ReturnType<typeof setupTest>;
type State = { rung: string | null; has: Record<string, boolean>; aiApp: boolean | null } | null;

async function person(t: T, slug: string) {
  const userId = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  return { userId, workspaceId };
}

async function grant(t: T, workspaceId: Id<"workspaces">, userId: Id<"users">, scopes = OWNER_SCOPES, clientId = MCP_CLIENT) {
  const accessToken = `cat_onboardstate_${Math.random().toString(16).slice(2)}${"0".repeat(16)}`;
  const hashedAccessToken = await hashToken(accessToken);
  await t.run(async (ctx) => {
    const known = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique();
    if (known === null) {
      await ctx.db.insert("oauthClients", {
        clientId,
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
      clientId,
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

describe("whether an AI app of theirs is connected (SUPA-349)", () => {
  let hashes = 0;
  /** A connection of `clientId`, as `seedGrant` makes it, ended when `status` says so. */
  async function connect(t: T, workspaceId: Id<"workspaces">, userId: Id<"users">, clientId: string, status: "active" | "revoked" = "active") {
    hashes += 1;
    const id = await seedGrant(t, workspaceId, userId, clientId, `aiapp-${hashes}`);
    if (status !== "active") await t.run(async (ctx) => await ctx.db.patch(id, { status }));
  }
  /** Read as their own Tex does: on a texting grant, which is never an AI app itself. */
  const readAsTex = async (t: T, who: { userId: Id<"users">; workspaceId: Id<"workspaces"> }) =>
    (await readState(t, await grant(t, who.workspaceId, who.userId, OWNER_SCOPES, "context_texts"), who.workspaceId))!.aiApp;

  test("no: Context's own clients, our desktop app and an ended connection are not one", async () => {
    const t = setupTest();
    const ada = await person(t, "ada");
    await connect(t, ada.workspaceId, ada.userId, "context_console");
    await connect(t, ada.workspaceId, ada.userId, "context_bot_runner_x");
    await t.run(async (ctx) => {
      await ctx.db.insert("oauthClients", { clientId: "mcp_desktop", clientName: "Context on ada-laptop", softwareId: DESKTOP_SOFTWARE_ID, redirectUris: ["http://127.0.0.1/callback"], hashedClientSecret: null, createdAt: Date.now() });
    });
    await connect(t, ada.workspaceId, ada.userId, "mcp_desktop");
    await connect(t, ada.workspaceId, ada.userId, "mcp_claude", "revoked");
    expect(await readAsTex(t, ada)).toBe(false);
  });

  test("yes: one on either side of Context's own clients, or in a shared workspace they are in", async () => {
    const t = setupTest();
    for (const clientId of ["claude-app", "mcp_claude"]) {
      const who = await person(t, clientId.replace("_", "-"));
      await connect(t, who.workspaceId, who.userId, clientId);
      expect(await readAsTex(t, who)).toBe(true);
    }
    const ada = await person(t, "ada");
    const ben = await person(t, "ben");
    const shared = await createWorkspace(t, ben.userId, "team-ben", { kind: "shared" });
    await addMember(t, shared, ada.userId, "member");
    await connect(t, shared, ada.userId, "mcp_claude");
    expect(await readAsTex(t, ada)).toBe(true);
    // Somebody else's connection in a workspace they share is not theirs.
    expect(await readAsTex(t, ben)).toBe(false);
  });

  test("couldn't tell: more ended connections than one read takes is null, never no", async () => {
    const t = setupTest();
    const ada = await person(t, "ada");
    for (let i = 0; i < AI_APP_GRANTS_MAX; i += 1) await connect(t, ada.workspaceId, ada.userId, `mcp_old_${String(i).padStart(3, "0")}`, "revoked");
    expect(await readAsTex(t, ada)).toBeNull();
  });

  test("couldn't tell: an active client whose registration is past the lookup cap is not a yes", async () => {
    const t = setupTest();
    const ada = await person(t, "ada");
    for (const clientId of ["mcp_desktop_a", "mcp_desktop_b"]) {
      await t.run(async (ctx) => {
        await ctx.db.insert("oauthClients", {
          clientId,
          clientName: "Context desktop",
          softwareId: DESKTOP_SOFTWARE_ID,
          redirectUris: ["http://127.0.0.1/callback"],
          hashedClientSecret: null,
          createdAt: Date.now(),
        });
      });
      await connect(t, ada.workspaceId, ada.userId, clientId);
    }
    expect(await t.run(async (ctx) => await aiAppConnected(ctx, ada.userId, 1))).toBeNull();
  });
});

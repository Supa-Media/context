import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  addMember,
  createUser,
  createWorkspace,
  gatewayPost,
  setupTest,
  withoutFixtureSessions,
  type TestConvex,
} from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import { RENDER_PASS_PROVIDER_ID, RENDER_PASS_TTL_MS, RENDER_PASSES_PER_HOUR, RENDER_SESSION_PURGE_MS } from "../functions/renderPasses";

/**
 * THE ONE-MINUTE PASS THE PAGE-PICTURE BROWSER SIGNS IN WITH (`functions/renderPasses.ts`;
 * Dev2, 2026-11-29: a picture of any page of the app, for an AI connection).
 *
 * A pass signs somebody in, so it is a credential. What must hold:
 *
 *  - only the gateway may ask, and only with a live token of the person's own AI connection that sees private notes
 *    and covers the workspace: never Context's own clients (Tex, a group chat), never a team-only connection;
 *  - the pass signs in that person and nobody else, once, within its minute; only its hash is kept;
 *  - the session it made is deleted afterwards even if the browser never signed out;
 *  - a person has a budget of passes an hour.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   `mayRender` not refusing `context_*` clients                          1
 *   `mayRender` not requiring `context:private`                           1
 *   `spend` keeping the row after a sign-in                               1
 *   `spend` ignoring `expiresAt`                                          1
 *   `purgeSession` skipped                                                1
 */

const ACCESS = "render-pass-test-access-token-not-a-real-one";
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
  vi.stubEnv("SITE_URL", "https://context.test");
  vi.stubEnv("CONVEX_SITE_URL", "https://context.test");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    throw new Error(`network access attempted: ${String(input)}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function world(t: TestConvex, grant: { clientId?: string; scopes?: string[]; texGroup?: boolean } = {}) {
  const ada = await createUser(t, "ada@home.example");
  const workspaceId = await createWorkspace(t, ada, "ada", { kind: "personal" });
  const bea = await createUser(t, "bea@home.example");
  const beaWorkspace = await createWorkspace(t, bea, "bea", { kind: "personal" });
  const clientId = grant.clientId ?? "client_claude";
  await t.run(async (ctx) => {
    await ctx.db.insert("oauthClients", { clientId, clientName: "Claude", redirectUris: [], hashedClientSecret: null, createdAt: 1 } as never);
    const texGroup = grant.texGroup
      ? { groupId: await ctx.db.insert("textGroups", { groupKey: "a".repeat(64), lastSeenAt: 1 } as never), coViewerIds: [], meterWorkspaceId: workspaceId }
      : undefined;
    await ctx.db.insert("oauthGrants", {
      workspaceId,
      userId: ada,
      clientId,
      scopes: grant.scopes ?? ["context:read", "context:write", "context:private"],
      hashedRefreshToken: await hashToken("refresh"),
      hashedAccessToken: await hashToken(ACCESS),
      accessTokenExpiresAt: Date.now() + HOUR,
      status: "active",
      createdAt: 1,
      ...(texGroup ? { texGroup } : {}),
    } as never);
  });
  return { ada, workspaceId, bea, beaWorkspace };
}

async function ask(t: TestConvex, workspaceId: Id<"workspaces">, options: { secret?: string | null; token?: string } = {}) {
  const response = await gatewayPost(t, "/gateway/render-pass", { accessToken: options.token ?? ACCESS, expectedWorkspaceId: String(workspaceId) }, { secret: options.secret });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as { render: { pass: string; slug: string } | null } | null };
}

async function signIn(t: TestConvex, pass: string) {
  const result = await t.action(api.auth.signIn, { provider: RENDER_PASS_PROVIDER_ID, params: { pass } });
  return result;
}

async function sessionUsers(t: TestConvex) {
  return await t.run(async (ctx) => withoutFixtureSessions(await ctx.db.query("authSessions").collect()).map((row) => row.userId));
}

describe("asking for a pass", () => {
  test("only the gateway may ask", async () => {
    const t = setupTest();
    const { workspaceId } = await world(t);
    expect((await ask(t, workspaceId, { secret: null })).status).toBe(401);
    expect((await ask(t, workspaceId, { secret: "wrong-secret" })).status).toBe(401);
  });

  test("the person's own AI connection gets one, with the workspace's name, and only its hash is kept", async () => {
    const t = setupTest();
    const { ada, workspaceId } = await world(t);
    const { body } = await ask(t, workspaceId);
    expect(body?.render?.slug).toBe("ada");
    expect(body?.render?.pass).toMatch(/^[0-9a-f]{64}$/);
    const rows = await t.run((ctx) => ctx.db.query("renderPasses").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(ada);
    expect(JSON.stringify(rows)).not.toContain(body!.render!.pass);
  });

  test("refused: a wrong token, a workspace the connection does not cover", async () => {
    const t = setupTest();
    const { workspaceId, beaWorkspace } = await world(t);
    expect((await ask(t, workspaceId, { token: "not-the-token" })).body).toEqual({ render: null });
    expect((await ask(t, beaWorkspace)).body).toEqual({ render: null });
  });

  test("a shared workspace the person is a member of is covered", async () => {
    const t = setupTest();
    const { ada, bea } = await world(t);
    const team = await createWorkspace(t, bea, "crew", { kind: "shared" });
    await addMember(t, team, ada, "member");
    expect((await ask(t, team)).body?.render?.slug).toBe("crew");
  });

  test("refused: Context's own clients, a group chat's grant, a connection without private notes", async () => {
    for (const grant of [{ clientId: "context_texts" }, { texGroup: true }, { scopes: ["context:read", "context:write"] }]) {
      const t = setupTest();
      const { workspaceId } = await world(t, grant);
      expect((await ask(t, workspaceId)).body).toEqual({ render: null });
      expect(await t.run((ctx) => ctx.db.query("renderPasses").collect())).toEqual([]);
    }
  });

  test(`${RENDER_PASSES_PER_HOUR} an hour, then none`, async () => {
    const t = setupTest();
    const { workspaceId } = await world(t);
    for (let i = 0; i < RENDER_PASSES_PER_HOUR; i++) expect((await ask(t, workspaceId)).body?.render).not.toBeNull();
    expect((await ask(t, workspaceId)).body).toEqual({ render: null });
  });
});

describe("signing in with it", () => {
  test("signs in the pass's person, once", async () => {
    const t = setupTest();
    const { ada, workspaceId } = await world(t);
    const pass = (await ask(t, workspaceId)).body!.render!.pass;
    expect((await signIn(t, pass)).tokens).toBeTruthy();
    expect(await sessionUsers(t)).toEqual([ada]);
    expect((await signIn(t, pass)).tokens).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("renderPasses").collect())).toEqual([]);
  });

  test("a pass a minute old signs in nobody", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { workspaceId } = await world(t);
    const pass = (await ask(t, workspaceId)).body!.render!.pass;
    vi.setSystemTime(Date.now() + RENDER_PASS_TTL_MS + 1);
    expect((await signIn(t, pass)).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("a made-up or malformed pass signs in nobody", async () => {
    const t = setupTest();
    await world(t);
    expect((await signIn(t, "f".repeat(64))).tokens).toBeNull();
    expect((await signIn(t, "short")).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("the session it made is deleted later, even if the browser never signed out; the person's other sessions stay", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { ada, workspaceId } = await world(t);
    const pass = (await ask(t, workspaceId)).body!.render!.pass;
    expect((await signIn(t, pass)).tokens).toBeTruthy();
    vi.setSystemTime(Date.now() + 60_000);
    const own = await t.run((ctx) => ctx.db.insert("authSessions", { userId: ada, expirationTime: Date.now() + HOUR }));
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const purge = jobs.find((job) => job.name.includes("renderPasses") && job.name.includes("purgeSession"));
    expect(purge).toBeDefined();
    expect(purge!.scheduledTime - purge!._creationTime).toBeGreaterThanOrEqual(RENDER_SESSION_PURGE_MS - 1_000);
    await t.mutation(internal.functions.renderPasses.purgeSession, purge!.args[0] as never);
    const left = await t.run(async (ctx) => withoutFixtureSessions(await ctx.db.query("authSessions").collect()));
    expect(left.map((row) => row._id)).toEqual([own]);
  });

  test("an unspent pass is swept", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { workspaceId } = await world(t);
    await ask(t, workspaceId);
    vi.setSystemTime(Date.now() + RENDER_PASS_TTL_MS + 1);
    await t.mutation(internal.functions.renderPasses.purgeExpired, {});
    expect(await t.run((ctx) => ctx.db.query("renderPasses").collect())).toEqual([]);
  });
});

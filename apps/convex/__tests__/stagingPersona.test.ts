/**
 * Tex's staging Worker on production Context reaches one staff test persona and nothing else (Billy, 2026-12-03;
 * `functions/lib/stagingPersona.ts`). Its own secret opens the texting doors only for bodies that name that persona,
 * a fictional phone, or both; the production texting secret is unchanged.
 *
 * Sabotage record (2026-12-03; each applied, the named test seen failing, reverted):
 * 1. `agentWorkerBody` not checking the staging body: "the staging secret is refused for another person…" fails.
 * 2. `stagingBodyIsPersonaOnly` allowing a body that names no subject: "a sweep that names nobody…" fails.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { setupTest } from "./fixtures.helpers";
import { stagingBodyIsPersonaOnly, stagingPersonaOf } from "../functions/lib/stagingPersona";

const STAGING_SECRET = "test-staging-agent-secret-not-a-real-one";
const PERSONA = "user_persona ws_persona";
const env = { TEX_STAGING_PERSONA: PERSONA };

async function post(path: string, body: unknown, secret: string) {
  const t = setupTest();
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return response.status;
}

describe("the staging texting secret", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("the persona setting names one user and one workspace, or nobody", () => {
    expect(stagingPersonaOf(env)).toEqual({ userId: "user_persona", workspaceId: "ws_persona" });
    for (const value of [undefined, "", "only_one", "a b c"]) expect(stagingPersonaOf({ TEX_STAGING_PERSONA: value })).toBeNull();
  });

  test("a body passes only when everything it names is the persona's or a fictional phone", () => {
    expect(stagingBodyIsPersonaOnly({ userId: "user_persona" }, env)).toBe(true);
    expect(stagingBodyIsPersonaOnly({ personalWorkspaceId: "ws_persona", phone: "+12025550123" }, env)).toBe(true);
    expect(stagingBodyIsPersonaOnly({ phone: "+12025550123", code: "123456" }, env)).toBe(true);
    expect(stagingBodyIsPersonaOnly({ userId: "user_someone" }, env)).toBe(false);
    expect(stagingBodyIsPersonaOnly({ personalWorkspaceId: "ws_persona", phone: "+12025551234" }, env)).toBe(false);
    expect(stagingBodyIsPersonaOnly({ userId: "user_persona", groupId: "g" }, env)).toBe(false);
    expect(stagingBodyIsPersonaOnly({ userId: "user_persona" }, {})).toBe(false);
  });

  test("a sweep that names nobody is refused", () => {
    expect(stagingBodyIsPersonaOnly({}, env)).toBe(false);
    expect(stagingBodyIsPersonaOnly({ cursor: null, limit: 50 }, env)).toBe(false);
  });

  test("the staging secret is refused for another person, and everywhere while unset", async () => {
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", PERSONA);
    expect(await post("/agent-texts/jobs/person", { userId: "user_someone" }, STAGING_SECRET)).toBe(403);
    expect(await post("/agent-texts/lab-export", { table: "texOldLine", cursor: null }, STAGING_SECRET)).toBe(403);
    expect(await post("/agent-texts/phones", { phones: ["+12025550123"] }, STAGING_SECRET)).toBe(403);
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", "");
    expect(await post("/agent-texts/jobs/person", { userId: "user_persona" }, STAGING_SECRET)).toBe(401);
  });

  test("a route that reads no subject of its own is refused, whatever the body names", async () => {
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", PERSONA);
    // Naming the persona in a key the route never reads says nothing about what the route touches: each of these
    // answers for everyone who texts Tex, whatever the body says, so the staging door must not open them at all.
    for (const path of ["/agent-texts/phones", "/agent-texts/routines/due", "/agent-texts/jobs/linked"]) {
      expect(await post(path, { userId: "user_persona" }, STAGING_SECRET)).toBe(403);
    }
    // And a route that does read a subject is refused when the body names it for somebody else, or not at all.
    expect(await post("/agent-texts/jobs/person", { userId: "user_persona" }, STAGING_SECRET)).toBe(403);
  });

  test("the persona's own body gets past the door with the staging secret", async () => {
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", PERSONA);
    // Each route's own subject key: `/agent-texts/jobs/person` reads `phone`, `/agent-texts/jobs/end` reads `userId`.
    // A body that names the persona in some other key is refused now, because the route would not have read it.
    expect([401, 403]).not.toContain(await post("/agent-texts/jobs/person", { phone: "+12025550123" }, STAGING_SECRET));
    expect([401, 403]).not.toContain(await post("/agent-texts/jobs/end", { userId: "user_persona", job: "heartbeat" }, STAGING_SECRET));
  });
});

describe("Tex Live's persona signs in with a staff-set password kept in 1Password", () => {
  test("its address takes a password, is held to its own workspace, and holds no Google connection", async () => {
    const { PASSWORD_ACCOUNTS, TEX_LIVE_EMAIL, passwordAccount } = await import("../functions/lib/reviewerPassword");
    expect(PASSWORD_ACCOUNTS).toContain(TEX_LIVE_EMAIL);
    expect(passwordAccount(" Tex-Live@context.invalid ")).toBe(TEX_LIVE_EMAIL);
    expect(passwordAccount("tex-live2@context.invalid")).toBeNull();
    const t = setupTest();
    const { isReservedReviewer, mayHoldGoogleConnection } = await import("../functions/lib/reviewerAccount");
    const userId = await t.run(async (ctx) => await ctx.db.insert("users", { email: TEX_LIVE_EMAIL, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
    expect(await t.run(async (ctx) => await isReservedReviewer(ctx as never, userId))).toBe(true);
    expect(await t.run(async (ctx) => await mayHoldGoogleConnection(ctx as never, userId))).toBe(false);
  });

  test("its password is never answered back or mailed: it is set only from 1Password", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    await expect(t.mutation(internal.functions.reviewerPasswords.set, { email: "tex-live@context.invalid" })).rejects.toThrow(/1Password/);
    await expect(t.action(internal.functions.reviewerPasswords.mailToTeam, { email: "tex-live@context.invalid" })).rejects.toThrow(/1Password/);
    const set = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: "tex-live@context.invalid", password: "A".repeat(20) });
    expect(set.expiresAt).toBeGreaterThan(Date.now());
  });
});

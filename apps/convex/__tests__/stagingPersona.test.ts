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
import { gatewayPost } from "./fixtures.helpers";
import { ACCESS_A, ACCESS_B, twoConnectedTenants } from "./controlPlane/fixtures.helpers";

const STAGING_SECRET = "test-staging-agent-secret-not-a-real-one";
const PERSONA = "user_persona ws_persona";
const env = { TEX_STAGING_PERSONA: PERSONA };

const TEST_ACCOUNT = "test-account@example.test";

async function postOn(t: ReturnType<typeof setupTest>, path: string, body: unknown, secret: string) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return response.status;
}

async function post(path: string, body: unknown, secret: string) {
  return await postOn(setupTest(), path, body, secret);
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
    const t = setupTest();
    const persona = await t.run(async (ctx) => await ctx.db.insert("users", { email: TEST_ACCOUNT, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    // Each route's own subject key: `/agent-texts/jobs/person` reads `phone`, `/agent-texts/jobs/end` reads `userId`.
    // A body that names the persona in some other key is refused now, because the route would not have read it.
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/jobs/person", { phone: "+12025550123" }, STAGING_SECRET));
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/jobs/end", { userId: persona, job: "heartbeat" }, STAGING_SECRET));
    // Tex's form wake asks for a grant by the persona's personal workspace id, which the route reads as its owner.
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/jobs/grant", { userId: "ws_persona", job: "heartbeat" }, STAGING_SECRET));
    // Another workspace's id is still refused.
    expect(await postOn(t, "/agent-texts/jobs/grant", { userId: "ws_someone", job: "heartbeat" }, STAGING_SECRET)).toBe(403);
  });
});

// Staging limited to the staging test account (staging checks approved by Seyi, 2026-12-05): the persona must be the
// account whose address is `TEX_LIVE_EMAIL`, or the staging secret opens nothing and the gateway's staging doors get no
// `texLivePersona`. Sabotage record (2026-12-06; each applied, the named test seen failing, reverted):
// 1. `agentWorkerBody` not asking `personaIsTexLive`: "a persona setting that names a staff member…" fails.
// 2. `isTexLivePersonaAccount` accepting the reserved fallback address: "…while TEX_LIVE_EMAIL is unset" fails.
describe("staging reaches only the staging test account", () => {
  afterEach(() => vi.unstubAllEnvs());
  const STAFF = "staff-member@example.test";
  const user = async (t: ReturnType<typeof setupTest>, email: string) =>
    await t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
  const isTexLive = async (t: ReturnType<typeof setupTest>, userId: string) => {
    const { internal } = await import("../_generated/api");
    return await t.query(internal.functions.texStagingPersona.personaIsTexLive, { userId });
  };

  test("the test account is the persona only when its address is TEX_LIVE_EMAIL", async () => {
    const t = setupTest();
    const account = await user(t, TEST_ACCOUNT);
    const staff = await user(t, STAFF);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv("TEX_STAGING_PERSONA", `${account} ws_persona`);
    expect(await isTexLive(t, account)).toBe(true);
    // Anyone else, the persona setting unchanged, is not.
    expect(await isTexLive(t, staff)).toBe(false);
    expect(await isTexLive(t, "not-an-id")).toBe(false);
  });

  test("a persona setting that names a staff member opens nothing, not even for their own body", async () => {
    const t = setupTest();
    await user(t, TEST_ACCOUNT);
    const staff = await user(t, STAFF);
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv("TEX_STAGING_PERSONA", `${staff} ws_staff`);
    expect(await isTexLive(t, staff)).toBe(false);
    expect(await postOn(t, "/agent-texts/jobs/end", { userId: staff, job: "heartbeat" }, STAGING_SECRET)).toBe(403);
    expect(await postOn(t, "/agent-texts/jobs/person", { phone: "+12025550123" }, STAGING_SECRET)).toBe(403);
  });

  test("the persona opens nothing while TEX_LIVE_EMAIL is unset, or names another address", async () => {
    const t = setupTest();
    const { TEX_LIVE_FALLBACK_EMAIL } = await import("../functions/lib/reviewerPassword");
    // Even an account that holds the reserved fallback address is not the test account: the setting must be set.
    const reserved = await user(t, TEX_LIVE_FALLBACK_EMAIL);
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", `${reserved} ws_persona`);
    expect(await isTexLive(t, reserved)).toBe(false);
    expect(await postOn(t, "/agent-texts/jobs/end", { userId: reserved, job: "heartbeat" }, STAGING_SECRET)).toBe(403);
    const account = await user(t, TEST_ACCOUNT);
    vi.stubEnv("TEX_STAGING_PERSONA", `${account} ws_persona`);
    vi.stubEnv("TEX_LIVE_EMAIL", "someone-else@example.test");
    expect(await isTexLive(t, account)).toBe(false);
    expect(await postOn(t, "/agent-texts/jobs/end", { userId: account, job: "heartbeat" }, STAGING_SECRET)).toBe(403);
  });

  test("the staging secret asking about a staff member's phone is refused", async () => {
    const t = setupTest();
    const account = await user(t, TEST_ACCOUNT);
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv("TEX_STAGING_PERSONA", `${account} ws_persona`);
    // A real number (not a fictional 555-01XX one), as a staff member's would be, on a route that reads a phone.
    expect(await postOn(t, "/agent-texts/jobs/person", { phone: "+12025551234" }, STAGING_SECRET)).toBe(403);
    expect(await postOn(t, "/agent-texts/jobs/person", { phone: "+12025550123", userId: "someone_else" }, STAGING_SECRET)).toBe(403);
    // The test account's own fictional phone still passes the door.
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/jobs/person", { phone: "+12025550123" }, STAGING_SECRET));
  });

  // Sabotage (2026-12-07): `/agent-texts/setup` given back its "phone" subject makes this fail with the account made.
  test("staging Tex can't set up a new number on production, even a fictional one (Dev, 2026-12-07)", async () => {
    const t = setupTest();
    const account = await user(t, TEST_ACCOUNT);
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv("TEX_STAGING_PERSONA", `${account} ws_persona`);
    expect(await postOn(t, "/agent-texts/setup", { phone: "+12125550188", flow: "model", peek: true }, STAGING_SECRET)).toBe(403);
    expect(await postOn(t, "/agent-texts/setup", { phone: "+12125550188", flow: "model", said: { name: "Ada" } }, STAGING_SECRET)).toBe(403);
    expect(await t.run(async (ctx) => await ctx.db.query("textSetups").collect())).toEqual([]);
  });

  test("the gateway's session says texLivePersona for the test account's grant alone", async () => {
    // Alice stands in for the test account (her address is TEX_LIVE_EMAIL here), Bob for a staff member.
    const { t, alice, bob, aliceWs, bobWs } = await twoConnectedTenants();
    const flag = async (accessToken: string) => {
      const answer = (await (await gatewayPost(t, "/gateway/session", { accessToken })).json()) as { session: Record<string, unknown> | null };
      expect(answer.session).not.toBeNull();
      return answer.session?.texLivePersona;
    };
    vi.stubEnv("TEX_LIVE_EMAIL", "alice@example.invalid");
    vi.stubEnv("TEX_STAGING_PERSONA", `${alice} ${aliceWs}`);
    expect(await flag(ACCESS_A)).toBe(true);
    expect(await flag(ACCESS_B)).toBeUndefined();
    // The setting pointed at the staff member's own ids: still not the test account.
    vi.stubEnv("TEX_STAGING_PERSONA", `${bob} ${bobWs}`);
    expect(await flag(ACCESS_B)).toBeUndefined();
    // Unset, nobody is.
    vi.stubEnv("TEX_STAGING_PERSONA", `${alice} ${aliceWs}`);
    vi.stubEnv("TEX_LIVE_EMAIL", "");
    expect(await flag(ACCESS_A)).toBeUndefined();
  });

  test("the gateway's word for a person object's session is the same, asked by id", async () => {
    // A token its person object answers never passes /gateway/session; the gateway asks this for the persona's id alone.
    const { t, alice, bob, aliceWs, bobWs } = await twoConnectedTenants();
    const word = async (userId: unknown) => ((await (await gatewayPost(t, "/gateway/staging-persona", { userId })).json()) as { texLivePersona: boolean }).texLivePersona;
    vi.stubEnv("TEX_LIVE_EMAIL", "alice@example.invalid");
    vi.stubEnv("TEX_STAGING_PERSONA", `${alice} ${aliceWs}`);
    expect(await word(alice)).toBe(true);
    expect(await word(bob)).toBe(false);
    expect(await word(undefined)).toBe(false);
    vi.stubEnv("TEX_STAGING_PERSONA", `${bob} ${bobWs}`);
    expect(await word(bob)).toBe(false);
  });

  test("setUp makes the test account's personal workspace once and answers its ids, and refuses while unset", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const setUp = () => t.mutation(internal.functions.texStagingPersona.setUp, {});
    await expect(setUp()).rejects.toThrow(/TEX_LIVE_EMAIL/);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    await expect(setUp()).rejects.toThrow(/set-reviewer-password/);
    const account = await user(t, TEST_ACCOUNT);
    await user(t, STAFF);
    const first = await setUp();
    expect(first.userId).toBe(account);
    const workspace = await t.run(async (ctx) => await ctx.db.get(first.workspaceId as never));
    expect(workspace).toMatchObject({ kind: "personal", createdBy: account });
    // Idempotent: a second run answers the same workspace and makes no other.
    expect(await setUp()).toEqual(first);
    // And with those ids set, the account is the staging persona.
    vi.stubEnv("TEX_STAGING_PERSONA", `${first.userId} ${first.workspaceId}`);
    expect(await isTexLive(t, account)).toBe(true);
  });

  test("setUp starts the test account's workspace on the free bucket, once, as a new account's first workspace", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const { MANAGED_R2_ACCOUNT_ID_ENV_VAR } = await import("../functions/lib/managedStorage");
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    await user(t, TEST_ACCOUNT);
    const plans = async (workspaceId: string) =>
      await t.run(async (ctx) => await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId as never)).collect());
    // A workspace made before storage was started here (a deployment that offered none) gets it on the next run.
    const made = await t.mutation(internal.functions.texStagingPersona.setUp, {});
    expect(await plans(made.workspaceId)).toEqual([]);
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
    expect(await t.mutation(internal.functions.texStagingPersona.setUp, {})).toEqual(made);
    const [plan, ...more] = await plans(made.workspaceId);
    expect(more).toEqual([]);
    expect(plan).toMatchObject({ managedStorage: true, freeManaged: true, status: "none" });
    // A third run changes nothing.
    await t.mutation(internal.functions.texStagingPersona.setUp, {});
    expect(await plans(made.workspaceId)).toEqual([plan]);
  });

  test("setUp tries provisioning again for a started bucket that never arrived, and status says where it stands with no id", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const { MANAGED_R2_ACCOUNT_ID_ENV_VAR } = await import("../functions/lib/managedStorage");
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
    expect(await t.query(internal.functions.texStagingPersona.status, {})).toEqual({ account: "none" });
    await user(t, TEST_ACCOUNT);
    const made = await t.mutation(internal.functions.texStagingPersona.setUp, {});
    // The first attempt failed and left no binding.
    await t.run(async (ctx) => {
      const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", made.workspaceId as never)).unique();
      await ctx.db.patch(plan!._id, { managedProvisioning: "failed", managedProvisioningError: "NOT_CONFIGURED", managedProvisioningAt: Date.now() });
    });
    const shown = await t.query(internal.functions.texStagingPersona.status, {});
    expect(shown).toMatchObject({ account: "found", workspace: "found", freeManagedOffered: true, binding: null, plan: { managedStorage: true, freeManaged: true, provisioning: "failed", provisioningError: "NOT_CONFIGURED" } });
    expect(shown).toMatchObject({ door: { personaSetOnControlPlane: false, personaNamesThisAccount: false, texLivePersona: false, workspacesReached: 1 } });
    vi.stubEnv("TEX_STAGING_PERSONA", `${made.userId} ${made.workspaceId}`);
    expect(await t.query(internal.functions.texStagingPersona.status, {})).toMatchObject({ door: { personaSetOnControlPlane: true, personaNamesThisAccount: true, personaNamesThisWorkspace: true, texLivePersona: true, workspacesReached: 1 } });
    expect(JSON.stringify(await t.query(internal.functions.texStagingPersona.status, {}))).not.toContain(made.userId);
    vi.stubEnv("TEX_STAGING_PERSONA", "");
    expect(JSON.stringify(shown)).not.toContain(made.workspaceId);
    expect(JSON.stringify(shown)).not.toContain(made.userId);
    const scheduledBefore = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.includes("provisionManagedStorage")).length);
    await t.mutation(internal.functions.texStagingPersona.setUp, {});
    const scheduledAfter = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.includes("provisionManagedStorage")).length);
    expect(scheduledAfter).toBe(scheduledBefore + 1);
  });

  test("setUp gives a workspace already on Premium Context's storage on that plan, with no plan change", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const { MANAGED_R2_ACCOUNT_ID_ENV_VAR } = await import("../functions/lib/managedStorage");
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
    await user(t, TEST_ACCOUNT);
    // Made while no storage was offered, then found on Premium (a founding account), as on production 2026-12-06.
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "");
    const made = await t.mutation(internal.functions.texStagingPersona.setUp, {});
    vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
    await t.run(async (ctx) => {
      await ctx.db.insert("workspacePlans", { workspaceId: made.workspaceId as never, managedStorage: false, fastSearch: false, status: "active", createdAt: 1, updatedAt: 1 } as never);
    });
    expect(await t.query(internal.functions.texStagingPersona.status, {})).toMatchObject({ freeManagedRefusal: "ALREADY_PREMIUM", plan: { status: "active", managedStorage: false } });
    const provisions = async () => await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.includes("provisionManagedStorage")).length);
    const before = await provisions();
    await t.mutation(internal.functions.texStagingPersona.setUp, {});
    expect(await provisions()).toBe(before + 1);
    expect(await t.query(internal.functions.texStagingPersona.status, {})).toMatchObject({ plan: { status: "active", managedStorage: true, freeManaged: null, provisioning: "running" } });
    // A second run while it runs starts nothing more.
    await t.mutation(internal.functions.texStagingPersona.setUp, {});
    expect(await provisions()).toBe(before + 1);
  });

  test("the sign-in key opens only the test account's address", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const { passwordAccount, passwordAccounts } = await import("../functions/lib/reviewerPassword");
    expect(passwordAccount(TEST_ACCOUNT)).toBe(TEST_ACCOUNT);
    for (const other of [STAFF, "staff-member@example.test ", "test-account@example.test.invalid"]) expect(passwordAccount(other)).toBeNull();
    expect(passwordAccounts()).not.toContain(STAFF);
  });
});

// The staging test account's address is deployment config, never written in this public repository: it is a real
// company account (Seyi, 2026-12-05). Sabotage: hard-code an address in `texLiveEmail`, keep the Google refusal in
// `mayHoldGoogleConnection`, or let it name a review account, and a case here fails.
describe("Tex's staging test account signs in with a staff-set password kept in 1Password", () => {
  afterEach(() => vi.unstubAllEnvs());
  const CONFIGURED = "staging-test@example.test";

  test("its address comes from TEX_LIVE_EMAIL, else a reserved address nobody holds", async () => {
    const { TEX_LIVE_FALLBACK_EMAIL, texLiveEmail } = await import("../functions/lib/reviewerPassword");
    expect(texLiveEmail({})).toBe(TEX_LIVE_FALLBACK_EMAIL);
    expect(TEX_LIVE_FALLBACK_EMAIL.endsWith(".invalid")).toBe(true);
    expect(texLiveEmail({ TEX_LIVE_EMAIL: " Staging-Test@Example.TEST " })).toBe(CONFIGURED);
    for (const bad of ["", "not an address", "a@b", "x @y.test"]) expect(texLiveEmail({ TEX_LIVE_EMAIL: bad })).toBe(TEX_LIVE_FALLBACK_EMAIL);
    // It can never be pointed at a review account, which would hand that account the staging account's rules.
    const { YC_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL } = await import("../functions/lib/reviewerPassword");
    for (const review of [YC_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL]) expect(texLiveEmail({ TEX_LIVE_EMAIL: review })).toBe(TEX_LIVE_FALLBACK_EMAIL);
  });

  test("its address takes a password, is held to its own workspace, and may hold its own Google connection", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", CONFIGURED);
    const { passwordAccounts, passwordAccount, TEX_LIVE_FALLBACK_EMAIL } = await import("../functions/lib/reviewerPassword");
    expect(passwordAccounts()).toContain(CONFIGURED);
    expect(passwordAccounts()).not.toContain(TEX_LIVE_FALLBACK_EMAIL);
    expect(passwordAccount(" Staging-Test@example.test ")).toBe(CONFIGURED);
    expect(passwordAccount("staging-test2@example.test")).toBeNull();
    const t = setupTest();
    const { isReservedReviewer, mayHoldGoogleConnection } = await import("../functions/lib/reviewerAccount");
    const userId = await t.run(async (ctx) => await ctx.db.insert("users", { email: CONFIGURED, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
    expect(await t.run(async (ctx) => await isReservedReviewer(ctx as never, userId))).toBe(true);
    expect(await t.run(async (ctx) => await mayHoldGoogleConnection(ctx as never, userId))).toBe(true);
    // Once the setting moves on, the old address is an ordinary account again.
    vi.stubEnv("TEX_LIVE_EMAIL", "");
    expect(await t.run(async (ctx) => await isReservedReviewer(ctx as never, userId))).toBe(false);
  });

  // The password is the stronger capability: it signs a bot into that account unattended, whatever the persona door
  // allows. `TEX_LIVE_EMAIL` and `TEX_STAGING_PERSONA` are set apart, so a typo in the address points the password at
  // somebody's real account — the reserved `@context.invalid` address used to make that impossible by construction.
  test("the staging password is refused when the configured address is somebody else's account", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const make = async (email: string) =>
      await t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
    const persona = await make("staging-persona@example.test");
    await make(CONFIGURED);
    vi.stubEnv("TEX_LIVE_EMAIL", CONFIGURED);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    await expect(
      t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: CONFIGURED, password: "A".repeat(20) }),
    ).rejects.toThrow(/persona/i);
  });

  test("the staging password is set where the address is the persona's own account", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const persona = await t.run(
      async (ctx) => await ctx.db.insert("users", { email: CONFIGURED, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never),
    );
    vi.stubEnv("TEX_LIVE_EMAIL", CONFIGURED);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    const set = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: CONFIGURED, password: "A".repeat(20) });
    expect(set.expiresAt).toBeGreaterThan(Date.now());
  });

  // Only a mismatch refuses: a first run, where no account exists at the address yet, still sets the password.
  test("the staging password is set on a first run, before the address has an account", async () => {
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    const persona = await t.run(
      async (ctx) => await ctx.db.insert("users", { email: "staging-persona@example.test", emailVerificationTime: 1, isActive: true, createdAt: 1 } as never),
    );
    vi.stubEnv("TEX_LIVE_EMAIL", CONFIGURED);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    const set = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: CONFIGURED, password: "A".repeat(20) });
    expect(set.expiresAt).toBeGreaterThan(Date.now());
  });

  test("its password is never answered back or mailed: it is set only from 1Password", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", CONFIGURED);
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    await expect(t.mutation(internal.functions.reviewerPasswords.set, { email: CONFIGURED })).rejects.toThrow(/1Password/);
    await expect(t.action(internal.functions.reviewerPasswords.mailToTeam, { email: CONFIGURED })).rejects.toThrow(/1Password/);
    const set = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: CONFIGURED, password: "A".repeat(20) });
    expect(set.expiresAt).toBeGreaterThan(Date.now());
  });
});

// Named developers on Tex's staging Worker (Billy's four conditions, 2026-12-05): off until TEX_STAGING_DEVELOPERS
// names one, and reached by their own ids, or by their own linked phone on the session and job-person routes only.
// Sabotage: drop the `developerPhone` check in `stagingBodyIsDeveloperOnly`, and the link/invite/unlink case fails.
describe("named developers on the staging texting door", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("the list is off until set, and a malformed list names nobody", async () => {
    const { stagingDevelopersOf } = await import("../functions/lib/stagingPersona");
    expect(stagingDevelopersOf({})).toEqual([]);
    expect(stagingDevelopersOf({ TEX_STAGING_DEVELOPERS: "u1 w1, u2 w2" })).toEqual([{ userId: "u1", workspaceId: "w1" }, { userId: "u2", workspaceId: "w2" }]);
    for (const bad of ["u1 w1, u2", "a b c", "u1/x w1"]) expect(stagingDevelopersOf({ TEX_STAGING_DEVELOPERS: bad })).toEqual([]);
  });

  test("a named developer's own ids pass the staging door; unset, or anyone else's, are refused", async () => {
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    expect(await post("/agent-texts/jobs/end", { userId: "user_dev", job: "heartbeat" }, STAGING_SECRET)).toBe(403);
    vi.stubEnv("TEX_STAGING_DEVELOPERS", "user_dev ws_dev");
    expect([401, 403]).not.toContain(await post("/agent-texts/jobs/end", { userId: "user_dev", job: "heartbeat" }, STAGING_SECRET));
    expect(await post("/agent-texts/jobs/end", { userId: "user_someone", job: "heartbeat" }, STAGING_SECRET)).toBe(403);
    expect(await post("/agent-texts/jobs/end", { userId: "user_dev", workspaceId: "ws_other", job: "heartbeat" }, STAGING_SECRET)).toBe(403);
  });

  test("a developer is reached by their own linked phone, only on the session and job-person routes, and by no one else's", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    const DEV_PHONE = "+12025550123";
    const OTHER_PHONE = "+12025550145";
    const SHARED_PHONE = "+12025550167";
    const TWICE_THEN_OTHER = "+12025550178";
    const { dev, other } = await t.run(async (ctx) => {
      const dev = await ctx.db.insert("users", { email: "dev@example.test" });
      const other = await ctx.db.insert("users", { email: "other@example.test" });
      await ctx.db.insert("phoneLinks", { userId: dev, phone: DEV_PHONE, linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: other, phone: OTHER_PHONE, linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: dev, phone: SHARED_PHONE, linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: other, phone: SHARED_PHONE, linkedAt: 1 });
      // The developer holds this one twice (a texted code and a sign-in), and someone else holds it after them.
      await ctx.db.insert("phoneLinks", { userId: dev, phone: TWICE_THEN_OTHER, linkedAt: 1, via: "text" });
      await ctx.db.insert("phoneLinks", { userId: dev, phone: TWICE_THEN_OTHER, linkedAt: 2, via: "sign_in" });
      await ctx.db.insert("phoneLinks", { userId: other, phone: TWICE_THEN_OTHER, linkedAt: 3 });
      return { dev, other };
    });
    const forbidden = async (path: string, body: unknown) => expect(await postOn(t, path, body, STAGING_SECRET)).toBe(403);
    const passes = async (path: string, body: unknown) => expect([401, 403]).not.toContain(await postOn(t, path, body, STAGING_SECRET));
    // Off: the list names nobody, so the developer's own phone is refused.
    await forbidden("/agent-texts/session", { phone: DEV_PHONE });
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${dev} ws_dev`);
    await passes("/agent-texts/session", { phone: DEV_PHONE });
    await passes("/agent-texts/jobs/person", { phone: DEV_PHONE });
    // Someone else's phone, a phone linked to two accounts, an unlinked one, or the developer's phone beside another's.
    await forbidden("/agent-texts/session", { phone: OTHER_PHONE });
    await forbidden("/agent-texts/session", { phone: SHARED_PHONE });
    await forbidden("/agent-texts/session", { phone: TWICE_THEN_OTHER });
    await forbidden("/agent-texts/session", { phone: "+12025550189" });
    await forbidden("/agent-texts/session", { phone: DEV_PHONE, to: OTHER_PHONE });
    await forbidden("/agent-texts/session", { phone: DEV_PHONE, userId: other });
    // Routes that link, invite, unlink, set up or share never open to a developer's phone.
    for (const path of ["/agent-texts/link", "/agent-texts/invite", "/agent-texts/unlink", "/agent-texts/setup", "/agent-texts/gmail", "/agent-texts/style"]) {
      await forbidden(path, { phone: DEV_PHONE });
    }
  });
});

// The Lab's own routes on staging (Dev, 2026-12-13: tex_dev test chats on staging Tex): `lab-who`, `lab-own-chat` and (Dev, 2026-12-14) `lab-group-session`
// open to a named developer's own live grant, and to nobody else's; every other Lab route stays closed to staging.
// Sabotage: let `stagingBodyIsDeveloperOnly`'s `accessToken` branch take any live grant, and "anyone else's grant" fails;
// register every Lab route with the subject, and "the rest of the Lab stays closed" fails.
describe("the Lab's routes on the staging door", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("a named developer's own grant reaches lab-who, lab-own-chat and lab-group-session on staging; anyone else's grant is refused", async () => {
    const { t, alice, aliceWs } = await twoConnectedTenants();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    const status = async (path: string, body: unknown) => await postOn(t, path, body, STAGING_SECRET);
    // Off: nobody is named, so even the developer's own grant is refused.
    expect(await status("/agent-texts/lab-who", { accessToken: ACCESS_A })).toBe(403);
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${alice} ${aliceWs}`);
    for (const path of ["/agent-texts/lab-who", "/agent-texts/lab-own-chat", "/agent-texts/lab-group-session"]) {
      expect([401, 403]).not.toContain(await status(path, { accessToken: ACCESS_A }));
      expect([401, 403]).not.toContain(await status(path, { accessToken: ACCESS_A, chat: "a".repeat(64) }));
      expect(await status(path, { accessToken: ACCESS_B, chat: "a".repeat(64) })).toBe(403);
      // Anyone else's grant, a made-up token, no token, or the developer's grant beside someone else's ids.
      expect(await status(path, { accessToken: ACCESS_B })).toBe(403);
      expect(await status(path, { accessToken: "cat_not_a_real_grant_000000000" })).toBe(403);
      expect(await status(path, {})).toBe(403);
      expect(await status(path, { accessToken: ACCESS_A, userId: "user_someone" })).toBe(403);
      expect(await status(path, { accessToken: ACCESS_A, phone: "+12025550199" })).toBe(403);
    }
    expect((await (await t.fetch("/agent-texts/lab-who", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${STAGING_SECRET}` }, body: JSON.stringify({ accessToken: ACCESS_A }) })).json())).toMatchObject({ status: "ok", userId: alice });
  });

  test("the rest of the Lab stays closed to staging, the developer's own grant included", async () => {
    const { t, alice, aliceWs } = await twoConnectedTenants();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${alice} ${aliceWs}`);
    for (const path of ["/agent-texts/lab-page", "/agent-texts/lab-shared", "/agent-texts/lab-tool-stats", "/agent-texts/lab-tex-stats", "/agent-texts/own-line"]) {
      expect(await postOn(t, path, { accessToken: ACCESS_A }, STAGING_SECRET)).toBe(403);
    }
  });
});

// Sabotage record (2026-12-06; each applied, the named test seen failing, reverted):
// 1. `stagingBodyIsSimulatedGroup` not looking up who each phone is linked to: "the simulator's group…" fails.
// 2. `/agent-texts/group` not opting in (`simulatedGroup`): the same test fails on its first pass.
// 3. `phoneOwner` / `phoneOwners` reading only the first 2 / 3 links (2026-12-06): a phone one account holds twice or
//    three times, then someone else, passed as theirs alone; "a developer is reached by their own linked phone…" and
//    "the simulator's group…" fail.
describe("the simulator's fictional group on the staging door", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("the simulator's group of the persona's fictional phones passes /agent-texts/group; nothing else does", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const PERSONA_PHONE = "+12025550111";
    const MEMBER = "+12025550122";
    const OTHERS_PHONE = "+12025550133";
    const HELD_THEN_OTHER = "+12025550144";
    const { persona } = await t.run(async (ctx) => {
      const persona = await ctx.db.insert("users", { email: TEST_ACCOUNT });
      const other = await ctx.db.insert("users", { email: "other@example.test" });
      await ctx.db.insert("phoneLinks", { userId: persona, phone: PERSONA_PHONE, linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: other, phone: OTHERS_PHONE, linkedAt: 1 });
      // The persona holds this one three times, and someone else holds it after them.
      for (const linkedAt of [1, 2, 3]) await ctx.db.insert("phoneLinks", { userId: persona, phone: HELD_THEN_OTHER, linkedAt });
      await ctx.db.insert("phoneLinks", { userId: other, phone: HELD_THEN_OTHER, linkedAt: 4 });
      return { persona };
    });
    const group = { line: "+15555550100", groupId: `sim-group-${"a".repeat(32)}`, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, MEMBER], mint: true };
    const status = async (body: unknown) => await postOn(t, "/agent-texts/group", body, STAGING_SECRET);
    // Unset: refused.
    expect(await status(group)).toBe(403);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    expect([401, 403]).not.toContain(await status(group));
    expect([401, 403]).not.toContain(await status({ ...group, command: { kind: "stop" } }));
    // Someone else's linked phone, a real number, a real group's id, no phone of the persona's, a sharing command, a
    // workspace named, or the persona no longer the test account: refused.
    expect(await status({ ...group, participants: [PERSONA_PHONE, OTHERS_PHONE] })).toBe(403);
    expect(await status({ ...group, sender: OTHERS_PHONE })).toBe(403);
    expect(await status({ ...group, participants: [PERSONA_PHONE, HELD_THEN_OTHER] })).toBe(403);
    expect(await status({ ...group, participants: [PERSONA_PHONE, "+12025551234"] })).toBe(403);
    expect(await status({ ...group, groupId: "3f2b9c1e-0000-4000-8000-000000000000" })).toBe(403);
    expect(await status({ ...group, sender: MEMBER, participants: [MEMBER] })).toBe(403);
    expect(await status({ ...group, command: { kind: "invite", slug: "someone" } })).toBe(403);
    expect(await status({ ...group, command: { kind: "share_mail", address: "a@example.test" } })).toBe(403);
    expect(await status({ ...group, named: ["someone"] })).toBe(403);
    vi.stubEnv("TEX_LIVE_EMAIL", "someone-else@example.test");
    expect(await status(group)).toBe(403);
    // No other route takes a simulated group.
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    expect(await postOn(t, "/agent-texts/group/name", group, STAGING_SECRET)).toBe(403);
    // Tex's line must be the simulator's fictional one, and an unreadable number refuses.
    expect(await status({ ...group, line: "+12025551234" })).toBe(403);
    expect(await status({ ...group, participants: [PERSONA_PHONE, 12025550122] })).toBe(403);
    expect(await status({ ...group, participants: [PERSONA_PHONE, "+1 202 555 0122"] })).toBe(403);
  });

  test("one real-format number in the simulator's group is refused, wherever it stands (Billy's condition 3)", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const PERSONA_PHONE = "+12025550111";
    const persona = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", { email: TEST_ACCOUNT });
      await ctx.db.insert("phoneLinks", { userId: id, phone: PERSONA_PHONE, linkedAt: 1 });
      return id;
    });
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    const group = { line: "+15555550100", groupId: `sim-group-${"b".repeat(32)}`, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, "+12025550122"] };
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/group", group, STAGING_SECRET));
    // 555-0200 is just past the fictional range; +1 202 555 1234 is an ordinary number; both are real-format.
    for (const real of ["+12025550200", "+12025551234", "+447700900123"]) {
      expect(await postOn(t, "/agent-texts/group", { ...group, participants: [PERSONA_PHONE, "+12025550122", real] }, STAGING_SECRET)).toBe(403);
      expect(await postOn(t, "/agent-texts/group", { ...group, participants: [real, PERSONA_PHONE] }, STAGING_SECRET)).toBe(403);
    }
  });

  test("the simulator's group row is marked staging and purgeable; a real chat's row is not touched", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const PERSONA_PHONE = "+12025550111";
    const persona = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", { email: TEST_ACCOUNT });
      await ctx.db.insert("phoneLinks", { userId: id, phone: PERSONA_PHONE, linkedAt: 1 });
      await ctx.db.insert("textGroups", { groupKey: "f".repeat(64), lastSeenAt: 1 });
      return id;
    });
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void logged.push(String(line)));
    await postOn(t, "/agent-texts/group", { line: "+15555550100", groupId: `sim-group-${"c".repeat(32)}`, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, "+12025550122"] }, STAGING_SECRET);
    spy.mockRestore();
    expect(logged.some((line) => line.includes('"staging_simulated_group"') && line.includes('"allowed"'))).toBe(true);
    expect(logged.join("\n")).not.toContain(PERSONA_PHONE);
    const rows = await t.run(async (ctx) => await ctx.db.query("textGroups").collect());
    expect(rows.filter((row) => row.staging === true)).toHaveLength(1);
    const { internal } = await import("../_generated/api");
    expect(await t.mutation(internal.functions.textGroupsStaging.purge, {})).toEqual({ removed: 1, more: false });
    const left = await t.run(async (ctx) => await ctx.db.query("textGroups").collect());
    expect(left.map((row) => row.groupKey)).toEqual(["f".repeat(64)]);
  });
});

// Sabotage record (2026-12-06; each applied, the named test seen failing, reverted):
// 1. `/agent-texts/decide/gate` not opting in (`simulatedGroupRow`): "decide's gate and usage…" fails on its first pass.
// 2. `stagingBodyIsSimulatedGroupRow` not reading the row's `staging` mark: the same test fails at "a real chat's row".
describe("decide's gate and usage for the simulator's group on the staging door", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("decide's gate and usage pass for a simulated group already let in, and for nothing else", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const PERSONA_PHONE = "+12025550111";
    const LINE = "+15555550100";
    const SIM = `sim-group-${"d".repeat(32)}`;
    const UNSEEN = `sim-group-${"e".repeat(32)}`;
    const REAL = `sim-group-${"9".repeat(32)}`;
    const { hashToken } = await import("../functions/lib/crypto");
    const realKey = await hashToken(`${LINE}:${REAL}`);
    const persona = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", { email: TEST_ACCOUNT });
      await ctx.db.insert("phoneLinks", { userId: id, phone: PERSONA_PHONE, linkedAt: 1 });
      // A row with no staging mark, as a real chat's is, even under a simulator-shaped id.
      await ctx.db.insert("textGroups", { groupKey: realKey, lastSeenAt: 1 });
      return id;
    });
    const gate = { chat: SIM, style: "attentive", line: LINE, sender: PERSONA_PHONE };
    const usage = { chat: SIM, style: "attentive", line: LINE, calls: 1, failed: 0, refused: 0, questions: 2, chars: 300, ms: 900 };
    const status = async (path: string, body: unknown) => await postOn(t, path, body, STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    // Before the simulator's group is let in through /agent-texts/group, it has no row: refused.
    expect(await status("/agent-texts/decide/gate", gate)).toBe(403);
    expect([401, 403]).not.toContain(await status("/agent-texts/group", { line: LINE, groupId: SIM, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, "+12025550122"] }));
    expect(await status("/agent-texts/decide/gate", gate)).toBe(200);
    expect(await status("/agent-texts/decide/usage", usage)).toBe(200);
    // A real chat's row, a group never let in, a real line or sender, a 1:1, or anything else named: refused.
    expect(await status("/agent-texts/decide/gate", { ...gate, chat: REAL })).toBe(403);
    expect(await status("/agent-texts/decide/gate", { ...gate, chat: UNSEEN })).toBe(403);
    expect(await status("/agent-texts/decide/gate", { ...gate, line: "+12025551234" })).toBe(403);
    expect(await status("/agent-texts/decide/gate", { ...gate, sender: "+12025551234" })).toBe(403);
    expect(await status("/agent-texts/decide/gate", { chat: SIM, style: "direct", sender: PERSONA_PHONE })).toBe(403);
    expect(await status("/agent-texts/decide/gate", { ...gate, workspaceId: "ws_persona" })).toBe(403);
    expect(await status("/agent-texts/decide/usage", { ...usage, chat: REAL })).toBe(403);
    // The persona no longer the test account: refused.
    vi.stubEnv("TEX_LIVE_EMAIL", "someone-else@example.test");
    expect(await status("/agent-texts/decide/gate", gate)).toBe(403);
  });
});

// Sabotage record (2026-12-08; each applied, the named test seen failing, reverted):
// 3. `/agent-texts/group/home-session` not opting in (`simulatedGroupHome`): "the home sign-in…" fails at its first pass.
// 4. `isStagingGroup` ignoring `heldBy`: the same test fails at "a staging row another account is in".
// 5. `stagingBodyIsSimulatedGroupHome` not checking the line is fictional: the same test fails at `REAL_LINE`.
describe("the home sign-in for the simulator's group on the staging door (Sayo via Billy, 2026-12-08)", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("the home sign-in passes for a simulated group already let in, and for nothing else", async () => {
    const t = setupTest();
    vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
    vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
    const PERSONA_PHONE = "+12025550111";
    const LINE = "+15555550100";
    const SIM = `sim-group-${"d".repeat(32)}`;
    const UNSEEN = `sim-group-${"e".repeat(32)}`;
    const REAL = `sim-group-${"9".repeat(32)}`;
    const SHARED = `sim-group-${"8".repeat(32)}`;
    const REAL_LINE = "+12025551234";
    const { hashToken } = await import("../functions/lib/crypto");
    const persona = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", { email: TEST_ACCOUNT });
      const other = await ctx.db.insert("users", { email: "someone@example.test" });
      await ctx.db.insert("phoneLinks", { userId: id, phone: PERSONA_PHONE, linkedAt: 1 });
      // A real chat's row (no staging mark), and a staging row another account is in.
      await ctx.db.insert("textGroups", { groupKey: await hashToken(`${LINE}:${REAL}`), lastSeenAt: 1 });
      await ctx.db.insert("textGroups", { groupKey: await hashToken(`${LINE}:${SHARED}`), lastSeenAt: 1, staging: true, reachPeople: [id, other] });
      // A staging row the persona alone is in, on a real-looking line (Bug Basher's gap, 2026-12-08): the line decides.
      await ctx.db.insert("textGroups", { groupKey: await hashToken(`${REAL_LINE}:${SIM}`), lastSeenAt: 1, staging: true, reachPeople: [id] });
      return id;
    });
    const status = async (body: unknown) => await postOn(t, "/agent-texts/group/home-session", body, STAGING_SECRET);
    vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ws_persona`);
    // Before /agent-texts/group lets the simulator's group in, it has no row: refused.
    expect(await status({ line: LINE, groupId: SIM })).toBe(403);
    expect([401, 403]).not.toContain(await postOn(t, "/agent-texts/group", { line: LINE, groupId: SIM, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, "+12025550122"] }, STAGING_SECRET));
    expect(await status({ line: LINE, groupId: SIM })).toBe(200);
    // A real chat's row, a group never let in, a staging row another account is in, a real line, anything else named.
    expect(await status({ line: LINE, groupId: REAL })).toBe(403);
    expect(await status({ line: LINE, groupId: UNSEEN })).toBe(403);
    expect(await status({ line: LINE, groupId: SHARED })).toBe(403);
    expect(await status({ line: REAL_LINE, groupId: SIM })).toBe(403);
    expect(await status({ line: LINE, groupId: SIM, workspaceId: "ws_persona" })).toBe(403);
    expect(await status({ groupId: SIM })).toBe(403);
    // The persona no longer the test account: refused.
    vi.stubEnv("TEX_LIVE_EMAIL", "someone-else@example.test");
    expect(await status({ line: LINE, groupId: SIM })).toBe(403);
  });
});

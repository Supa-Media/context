/**
 * `POST /agent-texts/unlink` with `wipe: true` (`functions/lib/account/stagingWipe.ts`): Tex's `tex:fresh` deletes the
 * developer's test account on staging, so the number meets onboarding again.
 *
 * Sabotage: drop the `isIsolatedStaging` check and "only the isolated staging deployment" fails; drop the shared
 * workspace check and "somebody else in a workspace" fails.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { REVIEWER_EMAIL } from "../../functions/lib/reviewerAccount";
import { addMember, createUser, createWorkspace, setupTest, type TestConvex } from "../fixtures.helpers";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";
const OTHER_PHONE = "+15555550111";
const STAGING = {
  APP_ENV: "staging",
  APP_ORIGIN: "https://staging.context.lc",
  STAGING_CONVEX_DEPLOYMENT: "example-deployment",
  CONVEX_CLOUD_URL: "https://example-deployment.convex.cloud",
};

let t: TestConvex;
beforeEach(() => {
  for (const [name, value] of Object.entries(STAGING)) vi.stubEnv(name, value);
  t = setupTest();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
});

async function ask(body: Record<string, unknown>, secret = AGENT_SECRET) {
  const response = await t.fetch("/agent-texts/unlink", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}
const wipe = async (phone = PHONE) => (await ask({ phone, wipe: true })).body.status;

async function account(phone: string, email: string, slug: string) {
  const userId = await createUser(t, email);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  await t.run((ctx) => ctx.db.insert("phoneLinks", { userId, phone, linkedAt: Date.now(), via: "text" }));
  return { userId, workspaceId };
}
const exists = (id: Id<"users"> | Id<"workspaces">) => t.run(async (ctx) => (await ctx.db.get(id)) !== null);

describe("wiping a test account by its phone", () => {
  test("deletes the account, its workspace and its username, and nobody else's", async () => {
    const mine = await account(PHONE, "a@example.invalid", "ada");
    const other = await account(OTHER_PHONE, "b@example.invalid", "bo");
    expect(await wipe()).toBe("wiped");
    expect(await exists(mine.userId)).toBe(false);
    expect(await exists(mine.workspaceId)).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("names").collect())).toHaveLength(1);
    expect(await exists(other.userId)).toBe(true);
    expect(await exists(other.workspaceId)).toBe(true);
    expect(await wipe()).toBe("nothing");
  });

  test("a setup left half done starts over", async () => {
    await t.run((ctx) => ctx.db.insert("textSetups", { stage: "asked", phone: PHONE, at: Date.now(), step: "handle" }));
    await t.run((ctx) => ctx.db.insert("rateLimits", { key: `texts.setup:${PHONE}`, windowStartedAt: Date.now(), count: 20 }));
    expect(await wipe()).toBe("nothing");
    expect(await t.run((ctx) => ctx.db.query("textSetups").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("rateLimits").collect())).toEqual([]);
  });

  test.each([
    ["production", { APP_ENV: "production", APP_ORIGIN: "https://context.lc" }],
    ["staging's name on another deployment", { CONVEX_CLOUD_URL: "https://your-deployment.convex.cloud" }],
    ["production's address", { APP_ORIGIN: "https://context.lc" }],
    ["no staging deployment named", { STAGING_CONVEX_DEPLOYMENT: "" }],
  ])("only the isolated staging deployment: refused on %s", async (_where, env) => {
    const mine = await account(PHONE, "a@example.invalid", "ada");
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(await wipe()).toBe("refused");
    expect(await exists(mine.userId)).toBe(true);
    expect(await exists(mine.workspaceId)).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("phoneLinks").collect())).toHaveLength(1);
  });

  test("refused when somebody else is in a workspace only it owns", async () => {
    const mine = await account(PHONE, "a@example.invalid", "ada");
    const team = await createWorkspace(t, mine.userId, "ada-team", { kind: "shared" });
    await addMember(t, team, await createUser(t, "friend@example.invalid"), "member", mine.userId);
    expect(await wipe()).toBe("refused");
    expect(await exists(mine.userId)).toBe(true);
    expect(await exists(team)).toBe(true);
  });

  test("refused for the reviewer's account", async () => {
    const reviewer = await account(PHONE, REVIEWER_EMAIL, "reviewer-one");
    expect(await wipe()).toBe("refused");
    expect(await exists(reviewer.userId)).toBe(true);
  });

  test("needs the texting Worker's secret, and a plain unlink still deletes nothing", async () => {
    const mine = await account(PHONE, "a@example.invalid", "ada");
    expect((await ask({ phone: PHONE, wipe: true }, "wrong")).status).toBe(401);
    expect((await ask({ phone: PHONE, wipe: "yes" })).status).toBe(400);
    expect((await ask({ phone: PHONE })).body).toEqual({ status: "unlinked" });
    expect(await exists(mine.userId)).toBe(true);
  });
});

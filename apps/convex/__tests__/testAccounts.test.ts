import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { isFictionalPhone } from "../functions/lib/testAccounts";
import { newPhoneAccount } from "../functions/phoneSignIn";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * Test users (`functions/lib/testAccounts.ts`; Dev, 2026-12-07: "just mark them as test users or something and get
 * them out of my dashboards, and out of my emails").
 *
 * Sabotage record (2026-12-07; each applied, the named test seen failing, reverted):
 * 1. `newPhoneAccount` not marking a fictional number: "an account made with a fictional number is marked" fails.
 * 2. The census reading only `archivedUserIds`: "Growth and Usage leave test users out" fails on the account count.
 * 3. `usageReportHandler` not skipping test workspaces: the same test fails on the active workspaces.
 * 4. `accountsPageHandler` writing `test: false`: "the People list says which accounts are test users" fails.
 * 5. `exportRows` keeping a test user's sign-up: "the usage export names test users only in testPeople" fails.
 */

const STAFF = "staff@context.invalid";

async function staffOf(t: TestConvex): Promise<Id<"users">> {
  vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
  return await createUser(t, STAFF);
}

async function phoneAccount(t: TestConvex, phone: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => await newPhoneAccount(ctx, phone));
}

const marks = async (t: TestConvex) => await t.run(async (ctx) => await ctx.db.query("testAccounts").collect());

describe("test users", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("a fictional number is a North American 555-01XX one, and nothing else", () => {
    for (const phone of ["+12125550101", "+12025550199", "+18135550123"]) expect(isFictionalPhone(phone)).toBe(true);
    for (const phone of ["+12125551234", "+12125550201", "+442075550101", "12125550101", "", null, undefined]) {
      expect(isFictionalPhone(phone)).toBe(false);
    }
  });

  test("an account made with a fictional number is marked; one made with a real number is not", async () => {
    const t = setupTest();
    const fake = await phoneAccount(t, "+12125550177");
    await phoneAccount(t, "+12125551234");
    expect((await marks(t)).map((row) => [row.userId, row.why])).toEqual([[fake, "fictional_phone"]]);
  });

  test("the backfill marks the accounts made before, once, and nobody else", async () => {
    const t = setupTest();
    const [fake, real] = await t.run(async (ctx) => [
      await ctx.db.insert("users", { phone: "+13055550142", phoneVerificationTime: 1 } as never),
      await ctx.db.insert("users", { phone: "+13055551234", phoneVerificationTime: 1 } as never),
    ]);
    expect(await t.mutation(internal.functions.testAccounts.backfill, {})).toEqual({ marked: 1, read: 2, done: true });
    expect(await t.mutation(internal.functions.testAccounts.backfill, {})).toEqual({ marked: 0, read: 2, done: true });
    expect((await marks(t)).map((row) => row.userId)).toEqual([fake]);
    expect((await marks(t)).map((row) => row.userId)).not.toContain(real);
  });

  test("the People list says which accounts are test users", async () => {
    const t = setupTest();
    const staff = await staffOf(t);
    const fake = await phoneAccount(t, "+12125550177");
    const page = await asUser(t, staff).query(api.functions.consolePeople.accountsPage, { paginationOpts: { cursor: null, numItems: 50 } });
    expect(page.page.find((row) => row.userId === fake)?.test).toBe(true);
    expect(page.page.find((row) => row.userId === staff)?.test).toBe(false);
  });

  test("Growth and Usage leave test users and their workspaces out", async () => {
    const t = setupTest();
    const staff = await staffOf(t);
    const fake = await phoneAccount(t, "+12125550177");
    const fakeSpace = await createWorkspace(t, fake, "signupabcdef", { kind: "personal" });
    const real = await createUser(t, "ada@example.invalid");
    const realSpace = await createWorkspace(t, real, "ada", { kind: "personal" });
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      for (const workspaceId of [fakeSpace, realSpace]) {
        await ctx.db.insert("usageActiveDaily", { day: today, workspaceId, surface: "mcp", at: now });
      }
    });
    const as = asUser(t, staff);
    const census = await as.query(api.functions.admin.censusReport, { days: 7 });
    // The staff member and Ada; never the test user.
    expect(census.accounts.total.count).toBe(2);
    expect(census.contexts.total.count).toBe(1);
    const usage = await as.query(api.functions.admin.usageReport, { days: 7 });
    expect(usage.activeContexts.distinctInWindow).toBe(1);
    expect(usage.totals.users.count).toBe(2);
    expect(usage.totals.workspaces.count).toBe(1);
  });

  test("the usage export names test users only in testPeople", async () => {
    const t = setupTest();
    const fake = await phoneAccount(t, "+12125550177");
    const real = await createUser(t, "ada@example.invalid");
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: Date.now() - 86_400_000 });
    expect(out.signups.map((row: { userId: string }) => row.userId)).toEqual([real]);
    expect(out.testPeople).toEqual([fake]);
  });
});

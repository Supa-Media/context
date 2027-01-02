import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * The console's Growth page asks for `leaveOutStaff`, which leaves our own team and synthetic accounts out of the
 * census and the usage report (`functions/lib/staffAccounts.ts`, SUPA-347). Every person here is made up.
 *
 * Sabotage record (2026-12-24; each applied, the named test seen failing, reverted):
 * 1. The reports reading a `console.growth-no-staff` row again: "a row left from the retired off switch ..." fails.
 * 2. The reports not asking for `leaveOutStaff`: "a page that does not ask ..." fails.
 * 3. The census dropping memberships of staff-made workspaces: "a customer in a workspace our team made ..." fails.
 * 4. The census not calling `withoutAccounts`: "a let-in staff member ..." fails.
 * 5. `usageReportHandler` always reading `testUserIds`: "Growth leaves ..." fails on the active workspaces.
 */

const STAFF = "staff@context.invalid";
const NOW = Date.now();
const TODAY = new Date(NOW).toISOString().slice(0, 10);

type World = { t: TestConvex; staff: Id<"users">; ada: Id<"users">; team: Id<"workspaces"> };

const active = async (t: TestConvex, workspaceId: Id<"workspaces">) =>
  await t.run(async (ctx) => await ctx.db.insert("usageActiveDaily", { day: TODAY, workspaceId, surface: "mcp", at: NOW }));

/** One staff member with a shared workspace, two synthetic accounts, and one customer, Ada. */
async function world(): Promise<World> {
  const t = setupTest();
  const staff = await createUser(t, STAFF);
  const team = await createWorkspace(t, staff, "ourteam", { kind: "shared" });
  const signup = await createUser(t, "check@example.invalid");
  const signupSpace = await createWorkspace(t, signup, "signupabcdef", { kind: "personal" });
  const texter = await createUser(t, "texter@example.invalid");
  const ada = await createUser(t, "ada@example.invalid");
  const adaSpace = await createWorkspace(t, ada, "ada", { kind: "personal" });
  await t.run(async (ctx) => {
    await ctx.db.insert("phoneLinks", { userId: texter, phone: "+12125550188", linkedAt: NOW });
  });
  for (const id of [team, signupSpace, adaSpace]) await active(t, id);
  return { t, staff, ada, team };
}

const reports = async ({ t, staff }: World, leaveOutStaff?: boolean) => {
  const args = { days: 7, ...(leaveOutStaff === undefined ? {} : { leaveOutStaff }) };
  const as = asUser(t, staff);
  return {
    census: await as.query(api.functions.admin.censusReport, args),
    usage: await as.action(api.functions.admin.usageReport, args),
  };
};

describe("Growth without staff", () => {
  beforeEach(() => vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF));
  afterEach(() => vi.unstubAllEnvs());

  test("Growth leaves staff, synthetic accounts and the workspaces they made out of every figure it draws", async () => {
    const { census, usage } = await reports(await world(), true);
    expect(census.staffLeftOut).toBe(true);
    expect(census.accounts.total.count).toBe(1);
    expect(census.accounts.newInWindow).toBe(1);
    expect(census.contexts.total.count).toBe(1);
    expect([census.contexts.personal, census.contexts.shared]).toEqual([1, 0]);
    expect(census.texAccess.canText).toBe(0);
    expect(census.growthFunnel.map((row) => row.count)).toEqual([1, 0, 0, 0]);
    expect(usage.activeContexts.distinctInWindow).toBe(1);
    expect(usage.activeContexts.points.at(-1)?.count).toBe(1);
  });

  test("a page that does not ask still counts everyone", async () => {
    const { census, usage } = await reports(await world());
    expect(census.staffLeftOut).toBe(false);
    expect(census.accounts.total.count).toBe(4);
    expect(census.contexts.total.count).toBe(3);
    expect(usage.activeContexts.distinctInWindow).toBe(3);
  });

  test("a row left from the retired off switch changes nothing: staff stay out", async () => {
    const w = await world();
    const before = await reports(w, true);
    await w.t.run(async (ctx) => {
      await ctx.db.insert("featureFlags", { flagId: "console.growth-no-staff", mode: "off", updatedBy: w.staff, updatedAt: NOW });
    });
    expect(before.census.staffLeftOut).toBe(true);
    expect(await reports(w, true)).toEqual(before);
  });

  test("a customer in a workspace our team made still counts as in a shared workspace", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("workspaceMembers", { workspaceId: w.team, userId: w.ada, role: "member", joinedAt: NOW });
    });
    const { census } = await reports(w, true);
    expect(census.contexts.shared).toBe(0);
    expect(census.growthFunnel.find((row) => row.step === "in-a-shared-workspace")?.count).toBe(1);
  });

  test("a let-in staff member leaves the waitlist funnel, and never reads as someone who did not sign up", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      for (const email of [STAFF, "ada@example.invalid", "pending@example.invalid"]) {
        await ctx.db.insert("waitlist", { email, status: "admitted", joinedAt: NOW, source: "login" });
      }
    });
    const { census } = await reports(w, true);
    expect(census.waitlist.growthFunnel.map((row) => row.count)).toEqual([2, 1, 0, 0]);
    expect(census.waitlist.notSignedUp.map((row) => row.email)).toEqual(["pending@example.invalid"]);
  });

  test("an account of any age is judged by who is staff today; one deleted is in no account figure", async () => {
    const w = await world();
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, `${STAFF},ada@example.invalid`);
    expect((await reports(w, true)).census.accounts.total.count).toBe(0);
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    expect((await reports(w, true)).census.accounts.total.count).toBe(1);

    const gone = await createUser(w.t, "gone@example.invalid");
    const goneSpace = await createWorkspace(w.t, gone, "gone", { kind: "personal" });
    await active(w.t, goneSpace);
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceMembers").collect()) if (row.userId === gone) await ctx.db.delete(row._id);
      await ctx.db.delete(goneSpace);
      await ctx.db.delete(gone);
    });
    const after = await reports(w, true);
    expect(after.census.accounts.total.count).toBe(1);
    // Its active days are kept, and nobody is left to say whose they were: counted, as before.
    expect(after.usage.activeContexts.distinctInWindow).toBe(2);
  });

  test("the accounts list says who is staff or synthetic, for Growth's own lists", async () => {
    const { t, staff } = await world();
    const page = await asUser(t, staff).query(api.functions.consolePeople.accountsPage, { paginationOpts: { cursor: null, numItems: 50 } });
    expect(page.page.filter((row) => !row.staff).map((row) => row.emails[0])).toEqual(["ada@example.invalid"]);
  });
});

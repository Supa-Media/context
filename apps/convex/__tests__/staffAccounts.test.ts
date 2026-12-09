import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { isSignupHandle, staffUserIds } from "../functions/lib/staffAccounts";
import { newPhoneAccount } from "../functions/phoneSignIn";
import { createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * Staff, test and synthetic accounts (`functions/lib/staffAccounts.ts`; Sayo through Billy, 2026-12-08, SUPA-188), so
 * Active humans (non-staff) and the console's Active page can leave them out.
 *
 * Sabotage record (2026-12-08; each applied, the named test seen failing, reverted):
 * 1. `staffUserIds` skipping the verified-address check: "an unverified staff address is not staff" fails.
 * 2. `staffUserIds` not reading `phoneLinks`: "every kind of staff account is found" fails on the texting number.
 * 3. `exportRows` leaving `staffPeople` out: "the usage export names staff in staffPeople" fails.
 */

const STAFF = "staff@context.invalid";

const staffOf = async (t: TestConvex) => (await t.run(async (ctx) => [...(await staffUserIds(ctx))])).sort();

describe("staff accounts", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("a signup handle is the staging check's: signup then lowercase letters", () => {
    for (const handle of ["signupabc", "signupqzx"]) expect(isSignupHandle(handle)).toBe(true);
    for (const handle of ["signup", "signup1", "signups-team", "mysignupabc", "Signupabc", "", null]) expect(isSignupHandle(handle)).toBe(false);
  });

  test("every kind of staff account is found, and a real person is not", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    const t = setupTest();
    const staff = await createUser(t, STAFF);
    const real = await createUser(t, "someone@example.test");
    await createWorkspace(t, real, "someone", { kind: "personal" });
    const fake = await t.run(async (ctx) => await newPhoneAccount(ctx, "+12125550177"));
    // A real sign-in number, but it texts Tex from a fictional one.
    const texter = await t.run(async (ctx) => await newPhoneAccount(ctx, "+12125551234"));
    await t.run(async (ctx) => await ctx.db.insert("phoneLinks", { userId: texter, phone: "+13055550142", linkedAt: 1 }));
    const signup = await createUser(t, "sam@example.test");
    await createWorkspace(t, signup, "signupqzx", { kind: "personal" });
    expect(await staffOf(t)).toEqual([staff, fake, texter, signup].sort());
  });

  test("an unverified staff address is not staff", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    const t = setupTest();
    await t.run(async (ctx) => await ctx.db.insert("users", { email: STAFF } as never));
    expect(await staffOf(t)).toEqual([]);
  });

  test("the usage export names staff in staffPeople, and keeps their rows", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    const t = setupTest();
    const staff: Id<"users"> = await createUser(t, STAFF);
    const body = await t.query(internal.functions.usagePeople.exportRows, { since: 0 });
    expect(body.staffPeople).toEqual([staff]);
    expect(body.testPeople).toEqual([]);
    expect(body.signups.map((row: { userId: string }) => row.userId)).toContain(staff);
  });
});

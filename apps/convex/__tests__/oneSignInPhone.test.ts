import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asPhoneOnly, asUser, captureError, createUser, errorCode, setupTest, type TestConvex } from "./fixtures.helpers";
import { META_PIXEL } from "../functions/lib/metaConversion";
import { googleIdsOf, googleRound, googleSignIn, signedInAs, stubWorld, textedCode, type Harness } from "./oneSignIn.helpers";

/**
 * SIGN-IN STEP 3, GOOGLE WITH NO MATCH: THE PHONE DECIDES (projects/sign-in-sign-up-redo/step-3-architecture.md).
 * Nothing is created until a phone's texted code is typed back, under the same check and guess limit as signing in
 * with a phone. A phone whose account has a confirmed email signs in only: no Google ID and no address go on it
 * until an emailed proof (the SIM-swap rule). A phone held by nobody makes the account then, through the gate, and
 * only a made account fires the signup alert and the ad conversions. "I'm new" without a phone is never for a Tex
 * arrival.
 */

// Outside the fictional 555-01XX range on purpose: a fictional number is a test user, whom no alert or ad network hears of.
const PHONE = "+12025550242";
let harness: Harness;

beforeEach(async () => {
  harness = await stubWorld();
  harness.claims = { sub: "g-new", email: "newcomer@gmail.com", email_verified: true, name: "New Comer" };
  vi.stubEnv("META_CAPI_TOKEN", "test-meta-token-not-real");
  META_PIXEL.id = "1234567890123456";
});

afterEach(() => {
  META_PIXEL.id = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function phoneHolder(t: TestConvex, email: string | null): Promise<Id<"users">> {
  return await t.run((ctx) =>
    ctx.db.insert("users", {
      ...(email === null ? {} : { email, emailVerificationTime: 1 }),
      phone: PHONE,
      phoneVerificationTime: 1,
      createdAt: 1,
      name: "Typed Name",
    }),
  );
}

/** Staff on the signup alert list, so a made account would schedule one. */
async function alertsOn(t: TestConvex) {
  const staff = await createUser(t, "staff@example.test");
  await t.run((ctx) => ctx.db.insert("signupAlertSubscribers", { userId: staff, createdAt: 1 }));
}

async function signupEffects(t: TestConvex): Promise<string[]> {
  return await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .map((job) => job.name)
      .filter((name) => /signupAlerts|xConversions|metaConversions/.test(name)),
  );
}

describe("no match: the phone decides", () => {
  test("the screen is asked for a phone, and a wrong texted code signs nobody in", async () => {
    const t = setupTest();
    await phoneHolder(t, null);
    const browser = await googleRound(t);
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "phone", allowNew: true });
    await textedCode(t, PHONE, "424242");
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code: "000000" })).tokens).toBeNull();
    // `{ g, key }` alone, with no phone, finishes nothing either.
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
  });

  test("into an account with a confirmed email: signs in by phone, leaves no google authAccount, and attaches only after an emailed proof", async () => {
    const t = setupTest();
    const holder = await phoneHolder(t, "holder@work.example");
    const browser = await googleRound(t);
    const code = await textedCode(t, PHONE);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code })).tokens).toBeTruthy();
    expect(await signedInAs(t)).toEqual([holder]);
    expect(await googleIdsOf(t, holder)).toEqual([]);
    const user = await t.run((ctx) => ctx.db.get(holder));
    expect(user?.email).toBe("holder@work.example");
    expect(await t.run((ctx) => ctx.db.query("signInEmails").collect())).toEqual([]);
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "attach_needs_email_proof" });

    const phoneOnly = await asPhoneOnly(t, holder);
    const refusal = await captureError(() => phoneOnly.view.mutation(api.functions.oneSignIn.attachGoogle, { g: browser.g!, key: browser.key }));
    expect(errorCode(refusal)).toBe("EMAIL_PROOF_REQUIRED");
    expect(await googleIdsOf(t, holder)).toEqual([]);

    // Somebody else's session, even with the key, cannot attach a row that names another account.
    const stranger = await createUser(t, "stranger@example.test");
    expect(await asUser(t, stranger).mutation(api.functions.oneSignIn.attachGoogle, { g: browser.g!, key: browser.key })).toEqual({ status: "expired" });
    expect(await googleIdsOf(t, stranger)).toEqual([]);

    expect(await asUser(t, holder).mutation(api.functions.oneSignIn.attachGoogle, { g: browser.g!, key: browser.key })).toEqual({ status: "attached" });
    expect(await googleIdsOf(t, holder)).toEqual(["g-new"]);
    expect((await t.run((ctx) => ctx.db.get(holder)))?.name).toBe("Typed Name");
  });

  test("into an account with no email: the Google address becomes its first email and the Google ID is recorded", async () => {
    const t = setupTest();
    const holder = await phoneHolder(t, null);
    const browser = await googleRound(t);
    const code = await textedCode(t, PHONE);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code })).tokens).toBeTruthy();
    expect(await signedInAs(t)).toEqual([holder]);
    expect(await googleIdsOf(t, holder)).toEqual(["g-new"]);
    const user = await t.run((ctx) => ctx.db.get(holder));
    expect(user?.email).toBe("newcomer@gmail.com");
    expect(user?.emailVerificationTime).toBeDefined();
    expect(user?.name).toBe("Typed Name");
  });

  test("ending in an existing phone holder fires no signup alert or conversion", async () => {
    const t = setupTest();
    await alertsOn(t);
    await phoneHolder(t, "holder@work.example");
    const browser = await googleRound(t);
    const code = await textedCode(t, PHONE);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code })).tokens).toBeTruthy();
    expect(await signupEffects(t)).toEqual([]);
  });

  test("a phone held by nobody makes the account now, through the gate, and only then fires the signup alert and conversion", async () => {
    const t = setupTest();
    await alertsOn(t);
    const browser = await googleRound(t);
    let code = await textedCode(t, PHONE);
    // Invite-only, and neither the address nor the phone was let in: nothing is made.
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code })).tokens).toBeNull();
    expect(await signupEffects(t)).toEqual([]);
    vi.stubEnv("OPEN_SIGNUP", "true");
    code = await textedCode(t, PHONE);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone: PHONE, code })).tokens).toBeTruthy();
    const [made] = await signedInAs(t);
    const user = await t.run((ctx) => ctx.db.get(made!));
    expect(user).toMatchObject({ phone: PHONE, email: "newcomer@gmail.com", name: "New Comer" });
    expect(await googleIdsOf(t, made!)).toEqual(["g-new"]);
    const effects = await signupEffects(t);
    expect(effects.filter((name) => name.includes("signupAlerts"))).toHaveLength(1);
    expect(effects.filter((name) => name.includes("metaConversions"))).toHaveLength(1);
  });
});

describe("I'm new, with no phone", () => {
  test("is refused for a Tex arrival", async () => {
    const t = setupTest();
    vi.stubEnv("OPEN_SIGNUP", "true");
    const browser = await googleRound(t, { from: "tex" });
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "phone", allowNew: false });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, newAccount: true })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toEqual([]);
  });

  test("makes an account otherwise, only through the gate", async () => {
    const t = setupTest();
    let browser = await googleRound(t);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, newAccount: true })).tokens).toBeNull();
    vi.stubEnv("OPEN_SIGNUP", "true");
    browser = await googleRound(t);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, newAccount: true })).tokens).toBeTruthy();
    const [made] = await signedInAs(t);
    expect(await googleIdsOf(t, made!)).toEqual(["g-new"]);
    expect((await t.run((ctx) => ctx.db.get(made!)))?.email).toBe("newcomer@gmail.com");
  });
});

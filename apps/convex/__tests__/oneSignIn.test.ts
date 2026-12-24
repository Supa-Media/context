import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { asUser, createUser, setupTest } from "./fixtures.helpers";
import { foldIn } from "../functions/lib/account/foldIn";
import { pkceChallengeFor } from "../functions/lib/googleOAuth";
import {
  googleIdsOf,
  googleRound,
  googleSignIn,
  mailedCode,
  signedInAs,
  stubWorld,
  type Harness,
  gmail,
} from "./oneSignIn.helpers";

/**
 * SIGN-IN STEP 3: GOOGLE, ONE PERSON, ONE ACCOUNT (projects/sign-in-sign-up-redo/step-3-architecture.md; signed off by
 * Seyi, 2026-12-09). The Google ID finds the person; a verified Gmail matching one account signs in there; any
 * other address takes a mailed code first; two matches or an unverified address are refused; a row is the starting
 * browser's alone, once, for 15 minutes; and with CONTEXT_ONE_SIGNIN unset nothing here answers.
 * The phone half is oneSignInPhone.test.ts.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 * Each guard broken once, both oneSignIn files run, then restored:
 *
 *   `decide` ignoring email_verified                                      1 (unverified refused)
 *   `finish` skipping the mailed-code check                               1 (non-Gmail before the code)
 *   two matches signing in to the first                                   1 (two-account match)
 *   phone into a confirmed-email account recording Google                 1 (phone path, Phone file)
 *   `fillNameIfEmpty` overwriting                                         2 (typed name; first email)
 *   `foldIn` not moving the Google ID                                     1 (fold)
 *   "I'm new" allowed for from=tex                                        1 (Phone file)
 *   signup effects on the phone-holder path                               1 (Phone file)
 *   row read or spent without the key                                     1
 *   row not deleted when spent                                            1 (spent once)
 *   row expiry ignored                                                    1 (15 minutes)
 *   provider and `finish` ignoring the flag                               1 (flag unset)
 *   routes ignoring the flag                                              2 (flag unset; flag on, no client)
 *   callback ignoring the start's cookie                                  1 (cookie)
 *   a wrong completion secret not spending the attempt                    1 (somebody else's secret)
 *   the completion secret's hash not compared                             1 (somebody else's secret)
 */

let harness: Harness;

beforeEach(async () => {
  harness = await stubWorld();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the flag", () => {
  test("no-google: the page is on, and Google is off even with a client set", async () => {
    const t = setupTest();
    expect(await t.query(api.functions.oneSignIn.settings, {})).toEqual({ on: true, google: true });
    vi.stubEnv("CONTEXT_ONE_SIGNIN", "no-google");
    expect(await t.query(api.functions.oneSignIn.settings, {})).toEqual({ on: true, google: false });
    expect((await t.fetch("/auth/google/start")).status).toBe(404);
    expect((await t.fetch("/auth/google/callback")).status).toBe(404);
  });

  test("unset: the routes answer 404, settings say off, and the provider refuses a row made while it was on", async () => {
    const t = setupTest();
    const ada = await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    expect(browser.g).not.toBeNull();
    vi.stubEnv("CONTEXT_ONE_SIGNIN", "");
    expect((await t.fetch("/auth/google/start?key_hash=x", { method: "GET" })).status).toBe(404);
    expect((await t.fetch("/auth/google/callback?state=x&code=y", { method: "GET" })).status).toBe(404);
    expect(await t.query(api.functions.oneSignIn.settings, {})).toEqual({ on: false, google: false });
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "refused", reason: "expired" });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
    expect(await googleIdsOf(t, ada)).toEqual([]);
  });

  test("on: settings say so, and Google only with its client set", async () => {
    const t = setupTest();
    expect(await t.query(api.functions.oneSignIn.settings, {})).toEqual({ on: true, google: true });
    vi.stubEnv("AUTH_GOOGLE_SECRET", "");
    expect(await t.query(api.functions.oneSignIn.settings, {})).toEqual({ on: true, google: false });
    expect((await t.fetch("/auth/google/start?key_hash=x", { method: "GET" })).status).toBe(404);
  });
});

describe("Google's round trip", () => {
  test("asks for openid email profile only, and lands on the app's fixed page with the row, next and from only", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t, { next: "/console/@ada", from: "tex" });
    expect(browser.landing!.origin + browser.landing!.pathname).toBe("https://app.example.test/login/google");
    expect([...browser.landing!.searchParams.keys()].sort()).toEqual(["from", "g", "next"]);
    expect(browser.landing!.searchParams.get("next")).toBe("/console/@ada");
    expect(browser.landing!.toString()).not.toContain("ada%40gmail");
    const start = await t.fetch(`/auth/google/start?key_hash=${"a".repeat(43)}&next=${encodeURIComponent("//evil.example")}`, { method: "GET" });
    const google = new URL(start.headers.get("location")!);
    expect(google.searchParams.get("scope")).toBe("openid email profile");
    expect(google.searchParams.get("redirect_uri")).toBe("https://convex.example.test/auth/google/callback");
    expect(google.searchParams.get("code_challenge_method")).toBe("S256");
    expect(google.toString()).not.toContain("evil");
  });

  test("a callback in a browser without the start's cookie gives no row: a sign-in somebody else started stays theirs", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t, { dropCookie: true });
    expect(browser.g).toBeNull();
    expect(harness.tokenCalls).toBe(0);
  });

  /**
   * The browser binding every third-party connect carries (connectBinding.test.ts): the completion secret goes to
   * the starting browser alone, and a callback with any other secret spends the attempt, so the state somebody holds
   * is never something to retry against.
   */
  test("a callback with somebody else's completion secret spends the attempt, and is the answer a state nobody issued gets", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const start = await t.fetch(`/auth/google/start?key_hash=${"a".repeat(43)}`, { method: "GET" });
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const cookie = /^([^;]+)/.exec(start.headers.get("set-cookie")!)![1];
    const [name, value] = cookie.split("=");
    const verifier = value.split(".")[1];
    const callback = (query: string, sent: string) =>
      t.fetch(`/auth/google/callback?${query}&code=fake-code`, { method: "GET", headers: { Cookie: sent } });

    const wrong = await callback(`state=${encodeURIComponent(state)}`, `${name}=not-the-one-kept.${verifier}`);
    const neverIssued = await callback("state=never-issued-at-all", cookie);
    expect(wrong.headers.get("location")).toBe(neverIssued.headers.get("location"));
    const afterwards = await callback(`state=${encodeURIComponent(state)}`, cookie);
    expect(new URL(afterwards.headers.get("location")!).searchParams.get("g")).toBeNull();
    expect(harness.tokenCalls).toBe(0);
  });

  test("the PKCE verifier rides in the starting browser's cookie, never through Google, and is what the exchange sends", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    expect(browser.g).not.toBeNull();
    const [completionSecret, verifier] = browser.cookie!.split("=")[1].split(".");
    expect(harness.lastTokenBody!.get("code_verifier")).toBe(verifier);
    const start = await t.fetch(`/auth/google/start?key_hash=${"a".repeat(43)}`, { method: "GET" });
    const google = start.headers.get("location")!;
    const [secondSecret, secondVerifier] = /^[^=]+=([^;]+)/.exec(start.headers.get("set-cookie")!)![1].split(".");
    expect(new URL(google).searchParams.get("code_challenge")).toBe(await pkceChallengeFor(secondVerifier));
    expect(google).not.toContain(secondVerifier);
    expect(google).not.toContain(secondSecret);
    const rows = await t.run((ctx) => ctx.db.query("googleSignIns").collect());
    expect(JSON.stringify(rows)).not.toContain(secondVerifier);
    expect(JSON.stringify(rows)).not.toContain(secondSecret);
    expect(completionSecret).not.toBe(secondSecret);
  });
});

describe("the linking table", () => {
  test("email_verified false or missing is refused, and signs nobody in", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    for (const claims of [{ sub: "g-1", email: gmail("ada"), email_verified: false }, { sub: "g-1", email: gmail("ada") }]) {
      harness.claims = claims;
      const browser = await googleRound(t);
      expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "refused", reason: "unverified" });
      expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
      expect((await googleSignIn(t, { g: browser.g, key: browser.key, newAccount: true })).tokens).toBeNull();
    }
    expect(await signedInAs(t)).toEqual([]);
  });

  test("a verified Gmail matching one account signs in there, records the Google ID and mails the account", async () => {
    const t = setupTest();
    const ada = await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "ready" });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeTruthy();
    expect(await signedInAs(t)).toEqual([ada]);
    expect(await googleIdsOf(t, ada)).toEqual(["g-1"]);
    expect(harness.mails.some((mail) => mail.to === gmail("ada") && mail.subject.includes("Google sign-in was added"))).toBe(true);
    expect(await asUser(t, ada).query(api.functions.oneSignIn.myGoogle, {})).toEqual({ email: gmail("ada") });
  });

  test("a verified non-Gmail address matching one account does not sign in before the mailed code is typed back", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@work.example");
    harness.claims = { sub: "g-2", email: "ada@work.example", email_verified: true };
    const browser = await googleRound(t);
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "email_code", masked: "a•••@work.example" });
    const code = mailedCode(harness);
    expect(code).toMatch(/^\d{6}$/);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
    const wrong = code === "000000" ? "000001" : "000000";
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, emailCode: wrong })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
    expect(await googleIdsOf(t, ada)).toEqual([]);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, emailCode: code })).tokens).toBeTruthy();
    expect(await signedInAs(t)).toEqual([ada]);
    expect(await googleIdsOf(t, ada)).toEqual(["g-2"]);
  });

  test("an address matching two accounts is refused: there is never a .first()", async () => {
    const t = setupTest();
    const ada = await createUser(t, gmail("ada"));
    const other = await createUser(t, "someone@example.test");
    await t.run((ctx) => ctx.db.insert("signInEmails", { userId: other, email: gmail("ada"), addedAt: 1 }));
    const browser = await googleRound(t);
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "refused", reason: "ambiguous" });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
    expect([...(await googleIdsOf(t, ada)), ...(await googleIdsOf(t, other))]).toEqual([]);
  });

  test("a returning Google sign-in keeps the name the person typed", async () => {
    const t = setupTest();
    const ada = await createUser(t, gmail("ada"));
    harness.claims = { sub: "g-1", email: gmail("ada"), email_verified: true, name: "Google Name" };
    let browser = await googleRound(t);
    await googleSignIn(t, { g: browser.g, key: browser.key });
    expect((await t.run((ctx) => ctx.db.get(ada)))?.name).toBe("Google Name");
    await t.run((ctx) => ctx.db.patch(ada, { name: "Ada Typed" }));
    harness.claims = { sub: "g-1", email: gmail("ada.new"), email_verified: true, name: "Another Google Name" };
    browser = await googleRound(t);
    // The Google ID finds her, though the address changed.
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "ready" });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeTruthy();
    expect((await t.run((ctx) => ctx.db.get(ada)))?.name).toBe("Ada Typed");
  });

  test("the Google ID survives a fold, so the next Google sign-in lands on the account it folded into", async () => {
    const t = setupTest();
    const empty = await createUser(t, gmail("ada"));
    const into = await createUser(t, "ada@work.example");
    let browser = await googleRound(t);
    await googleSignIn(t, { g: browser.g, key: browser.key });
    expect(await googleIdsOf(t, empty)).toEqual(["g-1"]);
    await t.run((ctx) => foldIn(ctx, empty, into));
    expect(await googleIdsOf(t, into)).toEqual(["g-1"]);
    browser = await googleRound(t);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeTruthy();
    expect((await signedInAs(t)).at(-1)).toBe(into);
  });
});

describe("a googleSignIns row", () => {
  test("can't be read or spent without the browser key", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    const stranger = "a-different-browser-key-of-good-length";
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: stranger })).toEqual({ kind: "refused", reason: "expired" });
    expect((await googleSignIn(t, { g: browser.g, key: stranger })).tokens).toBeNull();
    expect((await googleSignIn(t, { g: browser.g })).tokens).toBeNull();
    expect(await signedInAs(t)).toEqual([]);
  });

  test("is spent once", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeTruthy();
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
    expect(await signedInAs(t)).toHaveLength(1);
  });

  test("lapses 15 minutes after the callback", async () => {
    const t = setupTest();
    await createUser(t, gmail("ada"));
    const browser = await googleRound(t);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 15 * 60 * 1000 + 1 });
    expect(await t.query(api.functions.oneSignIn.googleState, { g: browser.g!, key: browser.key })).toEqual({ kind: "refused", reason: "expired" });
    expect((await googleSignIn(t, { g: browser.g, key: browser.key })).tokens).toBeNull();
  });
});

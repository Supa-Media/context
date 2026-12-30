import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { FROM_APP_WINDOW_MS, HEARD_WINDOW_MS, SIGNUP_CHANNEL_SPLIT_ENV, signupChannelSplitOn } from "../functions/signupChannels";
import type { UsageExport } from "../functions/usagePeople";
import { asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

/**
 * SIGN-UP CHANNELS (`functions/signupChannels.ts`): one channel per account, written once, when it is made or in
 * the hour after, and read into `@supa` `data/usage/sign-ups.csv` by `usagePeople.exportRows`. The classifier is
 * `apps/mobile/__tests__/signupChannel.test.ts`; the sheet merge is `apps/mcp/test/dataSyncUsage.test.mjs`.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `fromApp` without the window check: "an account older than an hour is never given a channel" fails.
 * 2. `recordSignupChannel` without the held check: "a channel is written once" fails.
 * 3. `exportRows` dropping the channel: "the export carries each new account's channel" fails.
 * 4. `heard` without the direct check: "a channel a referrer named is never replaced" fails.
 * 5. `recordSignupChannel` returning on any held row: "a channel written at creation is given the page's token once" fails.
 * 6. `exportRows` dropping the ref: "context.lc?ref=x-contextdotlc with no referrer ..." fails.
 * 7. `recordSignupChannel` passing `split` with the switch off: "switch off: every invited sign-up stays invite" fails.
 * 8. `wasInvited` answering `invitation` for a referral: "switch on: ... referral" fails.
 * 9. `guestPass.ts` dropping `invitedAs`: "switch on: ... guest pass" reads `invite` and fails.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** The three doors an invited account comes through, made the way the product makes them. */
async function invitedThreeWays(t: ReturnType<typeof setupTest>) {
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "split-team", { kind: "shared" });
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert("workspaceInvitations", { workspaceId, inviteeKind: "email", invitee: "invitee@example.invalid", role: "member", invitedBy: owner, token: "i".repeat(32), status: "pending", expiresAt: now + 86_400_000, createdAt: now }),
  );
  await t.run((ctx) => ctx.db.insert("referralInvites", { inviterUserId: owner, email: "referred@example.invalid", token: "r".repeat(32), status: "pending", createdAt: now, expiresAt: now + 86_400_000 }));
  const invitee = await createUser(t, "invitee@example.invalid");
  const referred = await createUser(t, "referred@example.invalid");
  const guest = await t.run((ctx) => ctx.db.insert("users", { phone: "+15555550177", phoneVerificationTime: now, createdAt: now }));
  await t.mutation(internal.functions.signupChannels.atCreation, { userId: invitee });
  await t.mutation(internal.functions.signupChannels.atCreation, { userId: referred });
  await t.mutation(internal.functions.signupChannels.atCreation, { userId: guest, invited: true, invitedAs: "guest_pass" });
  const channel = async (userId: Id<"users">) => (await channelsOf(t, userId)).map((row) => row.channel);
  return { invitation: await channel(invitee), referral: await channel(referred), guest_pass: await channel(guest) };
}

describe("the sign-up channel split (SUPA-121)", () => {
  test("the switch reads on only when it says on", () => {
    expect(signupChannelSplitOn({})).toBe(false);
    expect(signupChannelSplitOn({ [SIGNUP_CHANNEL_SPLIT_ENV]: "off" })).toBe(false);
    expect(signupChannelSplitOn({ [SIGNUP_CHANNEL_SPLIT_ENV]: " On " })).toBe(true);
  });

  test("switch off: every invited sign-up stays invite, as before", async () => {
    vi.stubEnv(SIGNUP_CHANNEL_SPLIT_ENV, "off");
    const t = setupTest();
    expect(await invitedThreeWays(t)).toEqual({ invitation: ["invite"], referral: ["invite"], guest_pass: ["invite"] });
  });

  test("switch on: a workspace invitation, a referral and a guest pass each land under their own channel, and the export carries them", async () => {
    vi.stubEnv(SIGNUP_CHANNEL_SPLIT_ENV, "on");
    const t = setupTest();
    const since = Date.now() - 1000;
    expect(await invitedThreeWays(t)).toEqual({ invitation: ["invitation"], referral: ["referral"], guest_pass: ["guest_pass"] });
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since });
    // The guest's fictional 555-01XX number makes it a test account, which the export leaves out.
    expect(exported.signups.map((row) => row.channel).filter((c) => c !== undefined).sort()).toEqual(["invitation", "referral"]);
  });

  test("switch on: a sign-up that can't be told apart stays invite, so nothing is mislabeled", async () => {
    vi.stubEnv(SIGNUP_CHANNEL_SPLIT_ENV, "on");
    const t = setupTest();
    const userId = await createUser(t, "note@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { path: "/s" } });
    expect((await channelsOf(t, userId)).map((row) => row.channel)).toEqual(["invite"]);
  });
});

async function channelsOf(t: ReturnType<typeof setupTest>, userId: Id<"users">) {
  return await t.run((ctx) => ctx.db.query("signupChannels").withIndex("by_user", (q) => q.eq("userId", userId)).collect());
}

describe("a sign-up's channel", () => {
  test("the page's first touch names it, and the cleaned touch is kept beside the channel", async () => {
    const t = setupTest();
    const userId = await createUser(t, "first@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://www.google.com", path: "/" }, site: "context" });
    const rows = await channelsOf(t, userId);
    expect(rows.map((row) => row.channel)).toEqual(["search"]);
    expect(rows[0].site).toBe("context");
    expect(rows[0].touch).toEqual({ referrer: "https://www.google.com", path: "/" });
    expect(Object.keys(rows[0]).sort()).toEqual(["_creationTime", "_id", "at", "channel", "site", "touch", "userId"]);
  });

  test("the export carries the sign-up site and first web touch beside the channel", async () => {
    const t = setupTest();
    const since = Date.now() - 1000;
    const userId = await createUser(t, "site@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://www.google.com", source: "google", medium: "organic", path: "/a" }, site: "tex" });
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since });
    const row = exported.signups.find((r) => r.userId === userId);
    expect(row?.site).toBe("tex");
    expect(row?.touch).toEqual({ referrer: "https://www.google.com", source: "google", medium: "organic", path: "/a" });
  });

  test("an unknown site is dropped, not refused, and the touch still names the channel", async () => {
    const t = setupTest();
    const userId = await createUser(t, "badsite@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://www.google.com", path: "/" }, site: "https://evil.example" });
    const rows = await channelsOf(t, userId);
    expect(rows.map((row) => [row.channel, row.site])).toEqual([["search", undefined]]);
  });

  test("a channel is written once: a later touch never changes it", async () => {
    const t = setupTest();
    const userId = await createUser(t, "once@example.invalid");
    const me = asUser(t, userId);
    await me.mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://t.co" } });
    await me.mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://chatgpt.com" } });
    expect((await channelsOf(t, userId)).map((row) => row.channel)).toEqual(["social"]);
  });

  test("an account older than an hour is never given a channel, so accounts from before this stay unknown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const userId = await createUser(t, "old@example.invalid");
    vi.setSystemTime(Date.now() + FROM_APP_WINDOW_MS + 1000);
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: {} });
    expect(await channelsOf(t, userId)).toEqual([]);
  });

  test("signed out, nothing is written", async () => {
    const t = setupTest();
    await t.mutation(api.functions.signupChannels.fromApp, { touch: {} });
    expect(await t.run((ctx) => ctx.db.query("signupChannels").collect())).toEqual([]);
  });

  test("the waitlist row's touch, kept when the address joined, wins over the page that signed in later", async () => {
    const t = setupTest();
    await t.mutation(api.functions.waitlist.enter, { email: "wait@example.invalid", touch: { referrer: "https://chatgpt.com/c/1?q=secret", source: "chatgpt.com", path: "/a" } });
    const row = await t.run((ctx) => ctx.db.query("waitlist").withIndex("by_email", (q) => q.eq("email", "wait@example.invalid")).unique());
    // Cleaned before it is stored: the origin only.
    expect(row?.touch).toEqual({ referrer: "https://chatgpt.com", source: "chatgpt.com", path: "/a" });
    const userId = await createUser(t, "wait@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: {} });
    expect((await channelsOf(t, userId)).map((r) => r.channel)).toEqual(["ai"]);
  });

  test("what the server knows: a referral waiting for the address is invite, an account set up by texting Tex is tex", async () => {
    const t = setupTest();
    const inviter = await createUser(t, "inviter@example.invalid");
    await t.run((ctx) => ctx.db.insert("referralInvites", { inviterUserId: inviter, email: "friend@example.invalid", token: "t".repeat(32), status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 86_400_000 }));
    const friend = await createUser(t, "friend@example.invalid");
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: friend });
    expect((await channelsOf(t, friend)).map((r) => r.channel)).toEqual(["invite"]);

    const texter = await t.run((ctx) => ctx.db.insert("users", { phone: "+15555550123", phoneVerificationTime: Date.now(), createdAt: Date.now() }));
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: texter, via: "tex" });
    expect((await channelsOf(t, texter)).map((r) => r.channel)).toEqual(["tex"]);
  });

  test("nothing known writes nothing: no guess", async () => {
    const t = setupTest();
    const userId = await createUser(t, "quiet@example.invalid");
    await t.mutation(internal.functions.signupChannels.atCreation, { userId });
    expect(await channelsOf(t, userId)).toEqual([]);
  });

  test("the export carries each new account's channel, and none for an account without one", async () => {
    const t = setupTest();
    const since = Date.now() - 1000;
    const withOne = await createUser(t, "with@example.invalid");
    const without = await createUser(t, "without@example.invalid");
    await asUser(t, withOne).mutation(api.functions.signupChannels.fromApp, { touch: {} });
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since });
    const byUser = new Map(exported.signups.map((row) => [row.userId, row]));
    expect(byUser.get(withOne)?.channel).toBe("direct");
    expect(byUser.get(without)).toBeDefined();
    expect(byUser.get(without)?.channel).toBeUndefined();
  });
});

describe("a sign-up's ref token", () => {
  test("context.lc?ref=x-contextdotlc with no referrer: the web sign-up keeps the token beside its channel, and the export carries it", async () => {
    const t = setupTest();
    const since = Date.now() - 1000;
    const userId = await createUser(t, "tagged@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { ref: "x-contextdotlc", path: "/" } });
    expect((await channelsOf(t, userId)).map((r) => [r.channel, r.ref])).toEqual([["other", "x-contextdotlc"]]);
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since });
    const row = exported.signups.find((r) => r.userId === userId);
    expect([row?.channel, row?.ref]).toEqual(["other", "x-contextdotlc"]);
  });

  test("a waitlist first touch is reused when the person later sets up by texting Tex", async () => {
    const t = setupTest();
    await t.run((ctx) => ctx.db.insert("waitlist", { phone: "+15555550188", status: "admitted", joinedAt: Date.now(), source: "homepage", touch: { ref: "x-contextdotlc", path: "/" } }));
    const texter = await t.run((ctx) => ctx.db.insert("users", { phone: "+15555550188", phoneVerificationTime: Date.now(), createdAt: Date.now() }));
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: texter, via: "tex" });
    expect((await channelsOf(t, texter)).map((r) => r.ref)).toEqual(["x-contextdotlc"]);
  });

  test("a waitlist web touch and site survive an account made by texting Tex", async () => {
    const t = setupTest();
    await t.run((ctx) => ctx.db.insert("waitlist", { phone: "+14155551234", status: "admitted", joinedAt: Date.now(), source: "login", site: "tex", touch: { source: "newsletter", path: "/" } }));
    const texter = await t.run((ctx) => ctx.db.insert("users", { phone: "+14155551234", phoneVerificationTime: Date.now(), createdAt: Date.now() }));
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: texter, via: "tex" });
    const rows = await channelsOf(t, texter);
    expect(rows.map((r) => [r.channel, r.site, r.touch])).toEqual([["other", "tex", { source: "newsletter", path: "/" }]]);
  });

  test("an admitted phone's web touch and site from phone sign-in survive texting Tex to create the account", async () => {
    const t = setupTest();
    const since = Date.now() - 1000;
    const phone = "+14155551235";
    await t.run((ctx) => ctx.db.insert("waitlist", { phone, status: "admitted", joinedAt: Date.now(), source: "login" }));
    await t.mutation(internal.functions.phoneSignIn.reserveSend, { phone, touch: { referrer: "https://www.google.com", path: "/" }, site: "tex" });
    expect(await t.run((ctx) => ctx.db.query("phoneSignupOrigins").withIndex("by_phone", (q) => q.eq("phone", phone)).first())).toMatchObject({ site: "tex", touch: { referrer: "https://www.google.com", path: "/" } });
    const texter = await t.run((ctx) => ctx.db.insert("users", { phone, phoneVerificationTime: Date.now(), createdAt: Date.now() }));
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: texter, via: "tex" });
    const rows = await channelsOf(t, texter);
    expect(rows.map((r) => [r.channel, r.site, r.touch])).toEqual([["search", "tex", { referrer: "https://www.google.com", path: "/" }]]);
    expect(await t.run((ctx) => ctx.db.query("phoneSignupOrigins").collect())).toEqual([]);
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since });
    const row = exported.signups.find((r) => r.userId === texter);
    expect([row?.channel, row?.site, row?.touch]).toEqual(["search", "tex", { referrer: "https://www.google.com", path: "/" }]);
  });

  test("a channel written at creation is given the page's token once, and the channel is not changed", async () => {
    const t = setupTest();
    const inviter = await createUser(t, "inv2@example.invalid");
    await t.run((ctx) => ctx.db.insert("referralInvites", { inviterUserId: inviter, email: "late@example.invalid", token: "u".repeat(32), status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 86_400_000 }));
    const friend = await createUser(t, "late@example.invalid");
    await t.mutation(internal.functions.signupChannels.atCreation, { userId: friend });
    const me = asUser(t, friend);
    await me.mutation(api.functions.signupChannels.fromApp, { touch: { ref: "x-contextdotlc" } });
    await me.mutation(api.functions.signupChannels.fromApp, { touch: { ref: "other-tag" } });
    expect((await channelsOf(t, friend)).map((r) => [r.channel, r.ref])).toEqual([["invite", "x-contextdotlc"]]);
  });

  test("a value that is not a short token is not kept", async () => {
    const t = setupTest();
    const userId = await createUser(t, "url@example.invalid");
    await asUser(t, userId).mutation(api.functions.signupChannels.fromApp, { touch: { ref: "https://evil.example/?q=secret" } });
    const rows = await channelsOf(t, userId);
    expect(rows.map((r) => r.channel)).toEqual(["other"]);
    expect(rows[0].ref).toBeUndefined();
  });
});

describe("How did you hear about us?", () => {
  test("with no referrer the answer becomes the channel and shows as answered; they can change it or take it back", async () => {
    const t = setupTest();
    const userId = await createUser(t, "heard@example.invalid");
    const me = asUser(t, userId);
    await me.mutation(api.functions.signupChannels.fromApp, { touch: {} });
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: true });
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: "x" })).toBe(true);
    expect((await channelsOf(t, userId)).map((r) => [r.channel, r.heard])).toEqual([["social", true]]);
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: true, answered: "x" });
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: "ai" })).toBe(true);
    expect((await channelsOf(t, userId)).map((r) => [r.channel, r.heard])).toEqual([["ai", true]]);
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: true, answered: "ai" });
    // Taken back, they are asked again and may answer again.
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: null })).toBe(true);
    expect((await channelsOf(t, userId)).map((r) => [r.channel, r.heard])).toEqual([["direct", undefined]]);
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: true });
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: "other" })).toBe(true);
    expect((await channelsOf(t, userId)).map((r) => r.channel)).toEqual(["other"]);
  });

  test("answered before any channel was written, it is the channel", async () => {
    const t = setupTest();
    const userId = await createUser(t, "early@example.invalid");
    expect(await asUser(t, userId).mutation(api.functions.signupChannels.heard, { answer: "friend" })).toBe(true);
    expect((await channelsOf(t, userId)).map((r) => r.channel)).toEqual(["invite"]);
  });

  test("a channel a referrer named is never replaced, and the chips are not shown for it", async () => {
    const t = setupTest();
    const userId = await createUser(t, "seen@example.invalid");
    const me = asUser(t, userId);
    await me.mutation(api.functions.signupChannels.fromApp, { touch: { referrer: "https://www.google.com" } });
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: false });
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: "x" })).toBe(false);
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: null })).toBe(false);
    expect((await channelsOf(t, userId)).map((r) => r.channel)).toEqual(["search"]);
  });

  test("the waitlist row's referrer wins over an answer given before the page's touch arrived", async () => {
    const t = setupTest();
    await t.mutation(api.functions.waitlist.enter, { email: "wl@example.invalid", touch: { referrer: "https://t.co" } });
    const userId = await createUser(t, "wl@example.invalid");
    expect(await asUser(t, userId).mutation(api.functions.signupChannels.heard, { answer: "search" })).toBe(false);
    expect((await channelsOf(t, userId)).map((r) => r.channel)).toEqual(["social"]);
  });

  test("an account older than a day is not asked and can't answer; signed out is never asked", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const userId = await createUser(t, "late@example.invalid");
    vi.setSystemTime(Date.now() + HEARD_WINDOW_MS + 1000);
    const me = asUser(t, userId);
    expect(await me.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: false });
    expect(await me.mutation(api.functions.signupChannels.heard, { answer: "x" })).toBe(false);
    expect(await channelsOf(t, userId)).toEqual([]);
    expect(await t.query(api.functions.signupChannels.heardAsk, {})).toEqual({ ask: false });
  });
});

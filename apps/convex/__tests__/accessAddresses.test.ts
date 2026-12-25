/**
 * An address on a row's list, and every way an account comes to hold it or stops (`functions/lib/accessHandOff/record.ts`):
 * each workspace whose rows name the address is sent who it is now (`grantFacts`), and the person's reach is sent.
 *
 * Every step is the deployment's own function, never a row written by hand. Every value is fake.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { grantFactsOf } from "../functions/lib/accessObjects/grantFacts";
import { hashOneTimeCode } from "../functions/lib/oneTimeCodes";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { gmail, googleRound, googleSignIn, stubWorld, textedCode, type Harness } from "./oneSignIn.helpers";

const LISTED = "listed@home.example";
let harness: Harness;

beforeEach(async () => {
  harness = await stubWorld();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Home = "convex" | "dual" | "object";

async function setHomes(t: TestConvex, workspaceId: Id<"workspaces">, homes: { access?: Home; personAccess?: Home }) {
  await t.run(async (ctx) => {
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, ...homes });
    else await ctx.db.patch(held._id, homes);
  });
}

/** A workspace with `address` on a note's list, another that names nobody, and what is queued from here on. */
async function world(address = LISTED) {
  const t = setupTest();
  const owner = await createUser(t, "addresses-owner@example.com");
  const shared = await createWorkspace(t, owner, "addresses-shared", { kind: "shared" });
  const other = await createWorkspace(t, owner, "addresses-other", { kind: "shared" });
  await setHomes(t, shared, { access: "object" });
  await setHomes(t, other, { access: "object" });
  await t.run(async (ctx) => {
    const nodeId = await ctx.db.insert("nodes", { workspaceId: shared, path: "projects/plan.md", name: "plan.md", kind: "file", observedAt: 1, access: { base: "private" } } as never);
    await ctx.db.insert("nodeAccess", { workspaceId: shared, nodeId, granteeKind: "email", granteeEmail: address, role: "view", at: 1, source: "owner" } as never);
  });
  const person = async (email: string, slug: string, personAccess: Home = "object") => {
    const userId = await createUser(t, email);
    const personal = await createWorkspace(t, userId, slug);
    await setHomes(t, personal, { personAccess });
    return { userId, personal };
  };
  const forget = async () =>
    await t.run(async (ctx) => {
      for (const entry of await ctx.db.query("accessObjectOutbox").collect()) await ctx.db.delete(entry._id);
    });
  /** The tables queued for a workspace. */
  const queued = async (workspaceId: Id<"workspaces">) =>
    [...new Set((await t.run((ctx) => ctx.db.query("accessObjectOutbox").collect())).filter((entry) => entry.workspaceId === workspaceId).flatMap((entry) => entry.tables))].sort();
  const fact = async () => (await t.run((ctx) => grantFactsOf(ctx, shared))).find((entry) => entry.kind === "email")?.value;
  return { t, shared, other, person, forget, queued, fact };
}

async function addEmail(t: TestConvex, userId: Id<"users">, email: string) {
  const code = "112233";
  const hashedCode = await hashOneTimeCode("sign-in-email", code);
  await t.run((ctx) => ctx.db.insert("signInEmailCodes", { userId, email, hashedCode, wrongTries: 0, expiresAt: Date.now() + 60_000 }));
  expect(await asUser(t, userId).action(api.functions.signInEmails.confirmAddEmail, { code })).toEqual({ status: "added" });
}

describe("an address on a list", () => {
  test("confirmed on Account settings, then taken off there", async () => {
    vi.useFakeTimers();
    const { t, shared, other, person, forget, queued, fact } = await world();
    const ada = await person("ada@home.example", "addresses-ada");
    await forget();
    expect(await fact()).toBeNull();
    await addEmail(t, ada.userId, "elsewhere@home.example");
    expect([await queued(shared), await queued(ada.personal)]).toEqual([[], []]);
    await addEmail(t, ada.userId, LISTED);
    expect(await fact()).toBe(ada.userId);
    expect([await queued(shared), await queued(ada.personal), await queued(other)]).toEqual([["grantFacts"], ["reach"], []]);

    await forget();
    await asUser(t, ada.userId).mutation(api.functions.signInEmails.removeEmail, { email: LISTED });
    expect(await fact()).toBeNull();
    expect([await queued(shared), await queued(ada.personal)]).toEqual([["grantFacts"], ["reach"]]);
  });

  test("confirmed by somebody whose own access is still Convex's", async () => {
    vi.useFakeTimers();
    const { t, shared, person, forget, queued, fact } = await world();
    const ada = await person("ada@home.example", "addresses-ada", "convex");
    await forget();
    await addEmail(t, ada.userId, LISTED);
    expect(await fact()).toBe(ada.userId);
    expect([await queued(shared), await queued(ada.personal)]).toEqual([["grantFacts"], []]);
  });

  test("added when a recovery's wait is up", async () => {
    vi.useFakeTimers();
    const { t, shared, person, forget, queued, fact } = await world();
    const ada = await person("ada@home.example", "addresses-ada");
    await t.run((ctx) => ctx.db.insert("emailRecoveries", { userId: ada.userId, email: LISTED, startedAt: 0, finishesAt: 1, hashedCancelToken: "x", status: "waiting" }));
    await forget();
    expect(await t.mutation(internal.functions.emailRecovery.finishDue, {})).toEqual({ finished: 1 });
    expect(await fact()).toBe(ada.userId);
    expect([await queued(shared), await queued(ada.personal)]).toEqual([["grantFacts"], ["reach"]]);
  });

  test("moved with an account that is folded in", async () => {
    vi.useFakeTimers();
    const { t, shared, person, forget, queued, fact } = await world();
    const ada = await person("ada@home.example", "addresses-ada");
    const empty = await createUser(t, LISTED);
    expect(await fact()).toBe(empty);
    await forget();
    await addEmail(t, ada.userId, LISTED);
    expect(await fact()).toBe(ada.userId);
    expect([await queued(shared), await queued(ada.personal)]).toEqual([["grantFacts"], ["reach"]]);
  });

  test("held by two accounts is nobody's; when one gives it up, the other's reach is sent", async () => {
    vi.useFakeTimers();
    const { t, shared, person, forget, queued, fact } = await world();
    const ada = await person("ada@home.example", "addresses-ada");
    const ben = await person(LISTED, "addresses-ben");
    await t.run((ctx) => ctx.db.insert("signInEmails", { userId: ada.userId, email: LISTED, addedAt: 1 }));
    expect(await fact()).toBeNull();
    await forget();
    await asUser(t, ada.userId).mutation(api.functions.signInEmails.removeEmail, { email: LISTED });
    expect(await fact()).toBe(ben.userId);
    expect([await queued(shared), await queued(ada.personal), await queued(ben.personal)]).toEqual([["grantFacts"], ["reach"], ["reach"]]);
  });

  test("confirmed by signing in with a mailed code", async () => {
    const { t, shared, person, forget, queued, fact } = await world();
    const ada = await person(LISTED, "addresses-ada");
    await t.run((ctx) => ctx.db.patch(ada.userId, { emailVerificationTime: undefined }));
    expect(await fact()).toBeNull();
    await t.action(api.auth.signIn, { provider: "email", params: { email: LISTED } });
    const code = harness.mails.map((mail) => /^(\d{6}) is your Context code$/.exec(mail.subject)?.[1]).find((found) => found !== undefined)!;
    await forget();
    vi.useFakeTimers();
    await t.action(api.auth.signIn, { provider: "email", params: { email: LISTED, code } });
    const holder = await fact();
    expect(holder).not.toBeNull();
    expect(await queued(shared)).toEqual(["grantFacts"]);
    expect([holder === ada.userId, await queued(ada.personal)]).toEqual([true, ["reach"]]);
  });

  test("becomes an account's first through Google and a texted code", async () => {
    const address = gmail("listed");
    const { t, shared, forget, queued, fact } = await world(address);
    const phone = "+15555550123";
    const ada = await t.run((ctx) => ctx.db.insert("users", { phone, phoneVerificationTime: Date.now(), createdAt: Date.now() }));
    harness.claims = { sub: "g-listed", email: address, email_verified: true };
    const browser = await googleRound(t);
    await forget();
    expect((await googleSignIn(t, { g: browser.g, key: browser.key, phone, code: await textedCode(t, phone) })).tokens).toBeTruthy();
    expect(await fact()).toBe(ada);
    expect(await queued(shared)).toEqual(["grantFacts"]);
  });
});

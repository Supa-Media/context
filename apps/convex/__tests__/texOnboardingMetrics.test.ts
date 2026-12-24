/**
 * Tex onboarding metrics (`functions/texOnboarding.ts`, `lib/texOnboarding.ts`, routes in `lib/gatewayRoutes/texOnboarding.ts`;
 * `docs/decisions/data-and-metrics/onboarding-funnel.md`). Pinned: a rung is derived from facts with times, never a
 * gate, and the B2a examples land where the design says; events are codes from closed lists and a repeat adds
 * nothing; the control plane records a Google connect's moments itself; Tex records by phone, behind its secret; the
 * Lab's map is counts for a developer only; the export carries account ids for the gateway to MAC, and codes; and an
 * account's events go with it.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-12-01)
 *
 *   `lifeRung` counting an offered about-you step as settled      1 failed ("an offer alone is not setup")
 *   `recordOnboarding` keeping a repeated step outcome            1 failed ("a repeat adds nothing")
 *   `onboardingEventOf` taking any name                           1 failed ("only codes are kept")
 *   `labOnboardingHandler` skipping the developer check           1 failed ("counts for a developer only")
 *   `deletePersonalRows` leaving onboarding events                1 failed ("an account's events go with it")
 *   `countRealAsk` skipping the tool check                         1 failed ("a 1:1 text answered with a tool ...")
 *
 * ## Sabotage record (2026-12-09, "left")
 *
 *   `hasLeft` ignoring `lastText`                                  2 failed ("left: no 1:1 text ...", "the last 1:1 text ...")
 *   `lastTextOf` counting a group turn                             1 failed ("the last 1:1 text ...")
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, seedGoogleConnection, setupTest, type TestConvex } from "./fixtures.helpers";
import { ACCESS_A, ACCESS_B, twoConnectedTenants } from "./controlPlane/fixtures.helpers";
import { capabilitiesAt, causeOf, hasLeft, LEFT_AFTER_DAYS, lifeRung, onboardingEventOf, type PersonFacts } from "../functions/lib/texOnboarding";
import { factsOf, recordOnboarding, rungsOf } from "../functions/texOnboarding";
import { deletePersonalRows } from "../functions/lib/account/personalRows";
import type { UsageExport } from "../functions/usagePeople";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const STAFF = "staff@example.invalid";
const ADA = "+15555550140";
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 30, 12);

beforeEach(() => vi.stubEnv("ADMIN_EMAILS", `${STAFF},alice@example.invalid`));
afterEach(() => vi.unstubAllEnvs());

async function post(t: TestConvex, path: string, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return { status: response.status, body: response.status === 200 ? ((await response.json()) as Record<string, unknown>) : null };
}

const empty = (joined = T0): PersonFacts => ({ joined, handle: null, gmail: [], calendar: [], connectors: [], routines: [], steps: [], facts: [], lastText: null });

describe("left, from the last 1:1 text (A6)", () => {
  const N = LEFT_AFTER_DAYS * DAY;
  test("left: no 1:1 text in the threshold's days, counted from sign-up when they never texted; a text brings them back", () => {
    expect(hasLeft(empty(), T0 + N - 1)).toBe(false);
    expect(hasLeft(empty(), T0 + N)).toBe(true);
    expect(hasLeft({ ...empty(), lastText: T0 + DAY }, T0 + N)).toBe(false);
    expect(hasLeft({ ...empty(), lastText: T0 + DAY }, T0 + DAY + N)).toBe(true);
    expect(rungsOf({ ...empty(), lastText: T0 + N }, T0 + N + 1).left).toBe(false);
  });
});

describe("the life rung, from facts with times (B2a)", () => {
  test("low on the ladder: setup done, one Gmail, two things remembered, is (b), with Email and one ask short of Habit", () => {
    const facts: PersonFacts = {
      ...empty(),
      handle: T0 + 1000,
      gmail: [{ at: T0 + 2000 }],
      steps: [
        { at: T0 + 1000, name: "name", outcome: "done" },
        { at: T0 + 3000, name: "about_you", outcome: "done" },
      ],
      facts: [{ at: T0 + 4000, name: "real_asks", value: 2 }],
    };
    expect(lifeRung(facts, T0 + DAY)).toBe("b");
    expect(capabilitiesAt(facts, T0 + DAY)).toMatchObject({ email: true, habit: false, calendar: false });
    // One more real ask is Habit (a metric threshold, tune later).
    expect(capabilitiesAt({ ...facts, facts: [...facts.facts, { at: T0 + 5000, name: "real_asks", value: 3 }] }, T0 + DAY).habit).toBe(true);
  });

  test("higher up: a calendar, the check-in on and a weekly reminder is (d), with Calendar and Check-ins", () => {
    const facts: PersonFacts = {
      ...empty(),
      handle: T0,
      calendar: [{ at: T0 + 1000 }],
      routines: [{ at: T0 + 2000 }],
      facts: [{ at: T0 + 3000, name: "checkin_on", value: 1 }],
    };
    expect(lifeRung(facts, T0 + DAY)).toBe("d");
    expect(capabilitiesAt(facts, T0 + DAY)).toMatchObject({ calendar: true, checkins: true, email: false, logins: false });
  });

  test("an offer alone is not setup: an about-you offered but not answered stays (a); skipping it counts", () => {
    const base: PersonFacts = { ...empty(), handle: T0, gmail: [{ at: T0 }], steps: [{ at: T0, name: "about_you", outcome: "offered" }] };
    expect(lifeRung(base, T0 + 1)).toBe("a");
    expect(lifeRung({ ...base, steps: [...base.steps, { at: T0 + 10, name: "about_you", outcome: "skipped" }] }, T0 + 11)).toBe("b");
    // Gmail skipped counts the same as connected.
    expect(lifeRung({ ...base, gmail: [], steps: [{ at: T0, name: "gmail", outcome: "skipped" }, { at: T0, name: "about_you", outcome: "done" }] }, T0 + 1)).toBe("b");
  });

  test("rungs are reached in any order, and read as they were at a moment: a disconnect or a paused routine moves them back", () => {
    // Logins and a routine with no setup at all is still (d): derived, never a gate.
    const active: PersonFacts = { ...empty(), routines: [{ at: T0 + 10, until: T0 + 3 * DAY }], facts: [{ at: T0 + 20, name: "saved_login", value: 1 }] };
    expect(lifeRung(active, T0 + DAY)).toBe("d");
    expect(lifeRung(active, T0 + 4 * DAY)).toBe("a");
    expect(lifeRung(active, T0 - 1)).toBeNull();
    const known: PersonFacts = { ...empty(), facts: [{ at: T0 + 5, name: "about_me_areas", value: 1 }, { at: T0 + 2 * DAY, name: "about_me_areas", value: 2 }] };
    expect(rungsOf(known, T0 + 8 * DAY)).toMatchObject({ now: "c", day1: "a", day7: "c" });
    // A checkpoint that has not come yet is empty.
    expect(rungsOf(known, T0 + 3 * DAY)).toMatchObject({ now: "c", day1: "a", day7: null });
  });
});

describe("events are codes from closed lists", () => {
  test("only codes are kept: a step, a connect with its cause, a fact as a small whole number", () => {
    expect(onboardingEventOf({ kind: "step", name: "about_you", outcome: "skipped", extra: "dropped" })).toEqual({ kind: "step", name: "about_you", outcome: "skipped" });
    expect(onboardingEventOf({ kind: "connect", name: "gmail", outcome: "failed", cause: "google_exchange_failed" })).toEqual({ kind: "connect", name: "gmail", outcome: "failed", cause: "google_exchange_failed" });
    expect(onboardingEventOf({ kind: "connect", name: "gmail", outcome: "started", cause: "x" })).toEqual({ kind: "connect", name: "gmail", outcome: "started" });
    expect(onboardingEventOf({ kind: "fact", name: "real_asks", value: 1000 })).toEqual({ kind: "fact", name: "real_asks", value: 100 });
    for (const bad of [
      { kind: "step", name: "Tell me about you", outcome: "done" },
      { kind: "step", name: "about_you", outcome: "maybe" },
      { kind: "connect", name: "gmail", outcome: "failed", cause: "Google said no" },
      { kind: "fact", name: "real_asks", value: 1.5 },
      { kind: "fact", name: "real_asks", value: -1 },
      { kind: "note", name: "about_you", outcome: "done" },
      { kind: "step", name: "__proto__", outcome: "done" },
      null,
      "step",
    ]) {
      const kept = onboardingEventOf(bad);
      if (kept?.kind === "connect") expect(kept).not.toHaveProperty("cause");
      else expect(kept).toBeNull();
    }
    expect(causeOf("GOOGLE_EXCHANGE_FAILED")).toBe("google_exchange_failed");
  });

  test("a repeat adds nothing: the same step outcome or fact value twice is one row; every connect moment counts", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const kept = await t.run(async (ctx) => [
      await recordOnboarding(ctx, ada, { kind: "step", name: "about_you", outcome: "offered" }),
      await recordOnboarding(ctx, ada, { kind: "step", name: "about_you", outcome: "offered" }),
      await recordOnboarding(ctx, ada, { kind: "step", name: "about_you", outcome: "done" }),
      await recordOnboarding(ctx, ada, { kind: "fact", name: "real_asks", value: 0 }),
      await recordOnboarding(ctx, ada, { kind: "fact", name: "real_asks", value: 2 }),
      await recordOnboarding(ctx, ada, { kind: "fact", name: "real_asks", value: 2 }),
      await recordOnboarding(ctx, ada, { kind: "connect", name: "gmail", outcome: "started" }),
      await recordOnboarding(ctx, ada, { kind: "connect", name: "gmail", outcome: "started" }),
    ]);
    expect(kept).toEqual([true, false, true, false, true, false, true, true]);
  });
});

async function texter(t: TestConvex, name: string, phone: string): Promise<Id<"users">> {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await post(t, "/agent-texts/link", { phone, code })).body?.status).toBe("linked");
  return userId;
}

describe("Tex records a texter's steps and facts by phone", () => {
  test("behind its secret, codes only, at most ten a call, and a phone nobody holds is gone", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    expect((await post(t, "/agent-texts/onboarding", { phone: ADA, events: [{ kind: "step", name: "about_you", outcome: "done" }] }, "not-the-secret")).status).toBe(401);
    const sent = await post(t, "/agent-texts/onboarding", {
      phone: ADA,
      events: [
        { kind: "step", name: "about_you", outcome: "done" },
        { kind: "fact", name: "about_me_areas", value: 2 },
        { kind: "step", name: "about_you", outcome: "my whole life story" },
      ],
    });
    expect(sent.body).toEqual({ status: "ok", kept: 2 });
    expect((await post(t, "/agent-texts/onboarding", { phone: "+15555550199", events: [{ kind: "step", name: "gmail", outcome: "skipped" }] })).body).toEqual({ status: "gone", kept: 0 });
    expect((await post(t, "/agent-texts/onboarding", { phone: ADA, events: Array(11).fill({ kind: "step", name: "gmail", outcome: "skipped" }) })).body).toEqual({ status: "bad_request" });
    expect((await post(t, "/agent-texts/onboarding", { phone: ADA })).body).toEqual({ status: "bad_request" });
    const facts = await t.run((ctx) => factsOf(ctx, ada));
    expect(facts?.steps.map((s) => [s.name, s.outcome])).toEqual([["about_you", "done"]]);
    // A handle and an about-you done, but Gmail neither connected nor skipped: About me's two areas make it (c).
    expect(lifeRung(facts!, Date.now())).toBe("c");
  });
});

describe("setting up by text records the handle step", () => {
  test("a phone set up by text has its handle step done, and its rung reads the handle", async () => {
    const t = setupTest();
    await t.run((ctx) => ctx.db.insert("waitlist", { phone: ADA, status: "admitted", joinedAt: 1, source: "login" }));
    await post(t, "/agent-texts/setup", { phone: ADA, flow: "model", peek: true });
    expect((await post(t, "/agent-texts/setup", { phone: ADA, flow: "model", said: { word: "Ada" } })).body?.status).toBe("set_up");
    const rows = await t.run((ctx) => ctx.db.query("texOnboardingEvents").collect());
    expect(rows.map((row) => [row.kind, row.name, row.outcome])).toEqual([["step", "handle", "done"]]);
    expect((await t.run((ctx) => factsOf(ctx, rows[0].userId)))?.handle).not.toBeNull();
  });
});

describe("real asks are counted from Tex's turns", () => {
  test("a 1:1 text answered with a tool that worked counts once; a group text, a failure or a bare reply does not", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    const { accessToken } = (await post(t, "/agent-texts/session", { phone: ADA })).body as { accessToken: string };
    const turn = (body: Record<string, unknown>) =>
      gatewayPost(t, "/gateway/agent-turn", {
        accessToken,
        expectedWorkspaceId: null,
        provider: "builtin",
        model: "@cf/fake/model",
        outcome: "answered",
        kind: "one",
        ms: 100,
        modelMs: 50,
        toolMs: 50,
        rounds: 1,
        inputTokens: 1,
        outputTokens: 1,
        trace: [{ kind: "model", ok: true, ms: 50 }, { kind: "tool", tool: "write", ok: true, ms: 50 }],
        ...body,
      });
    await turn({});
    await turn({});
    await turn({ kind: "group" });
    await turn({ outcome: "failed" });
    await turn({ trace: [{ kind: "model", ok: true, ms: 50 }] });
    await turn({ trace: [{ kind: "tool", tool: "write", ok: false, ms: 50 }] });
    const facts = await t.run((ctx) => factsOf(ctx, ada));
    expect(facts?.facts.filter((f) => f.name === "real_asks").map((f) => f.value)).toEqual([1, 2]);
  });

  test("the last 1:1 text is their latest texted 1:1 turn; a group turn is not one, and none is null", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    expect((await t.run((ctx) => factsOf(ctx, ada)))?.lastText).toBeNull();
    const { accessToken } = (await post(t, "/agent-texts/session", { phone: ADA })).body as { accessToken: string };
    const turn = (kind: string) =>
      gatewayPost(t, "/gateway/agent-turn", { accessToken, expectedWorkspaceId: null, provider: "builtin", model: "@cf/fake/model", outcome: "answered", kind, ms: 1, modelMs: 1, toolMs: 0, rounds: 1, inputTokens: 1, outputTokens: 1, trace: [{ kind: "model", ok: true, ms: 1 }] });
    await turn("group");
    expect((await t.run((ctx) => factsOf(ctx, ada)))?.lastText).toBeNull();
    await turn("one");
    const [row] = await t.run((ctx) => ctx.db.query("agentTurns").order("desc").take(1));
    const facts = await t.run((ctx) => factsOf(ctx, ada));
    expect(facts?.lastText).toBe(row.at);
    expect(facts === null ? null : rungsOf(facts, row.at + LEFT_AFTER_DAYS * DAY).left).toBe(true);
    expect(facts === null ? null : rungsOf(facts, row.at + LEFT_AFTER_DAYS * DAY - 1).left).toBe(false);
  });
});

describe("the control plane records a Google connect's moments itself", () => {
  test("sent to Google is started; a failed exchange is failed with its cause; a saved Gmail is finished", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const workspaceId = await createWorkspace(t, ada, "ada", { kind: "personal" });
    await t.mutation(internal.functions.googleConnect.parkAttempt, {
      hashedState: "a".repeat(64),
      hashedCompletion: "b".repeat(64),
      encryptedVerifier: "not-a-real-verifier",
      workspaceId,
      startedBy: ada,
      redirectUri: "https://example.invalid/connect/google",
      products: ["gmail"],
      backfillDays: 30,
      folders: ["inbox"],
      attachmentMode: "store",
      attachmentRetentionDays: 30,
    });
    await t.mutation(internal.functions.googleConnect.recordConnectFailure, { workspaceId, errorCode: "GOOGLE_EXCHANGE_FAILED", message: "fake" });
    await t.mutation(internal.functions.calendarConnect.recordCalendarConnectFailure, { workspaceId, errorCode: "CALENDAR_CODE_EXPIRED", message: "fake" });
    const rows = await t.run((ctx) => ctx.db.query("texOnboardingEvents").collect());
    expect(rows.map((row) => [row.userId, row.kind, row.name, row.outcome, row.cause])).toEqual([
      [ada, "connect", "gmail", "started", undefined],
      [ada, "connect", "gmail", "failed", "google_exchange_failed"],
      [ada, "connect", "calendar", "failed", "calendar_code_expired"],
    ]);
    // A saved Gmail is counted from its connection row, which `factsOf` reads.
    await seedGoogleConnection(t, { workspaceId, boundBy: ada });
    expect((await t.run((ctx) => factsOf(ctx, ada)))?.gmail).toHaveLength(1);
  });
});

async function labWorld() {
  const tenants = await twoConnectedTenants();
  const staff = await createUser(tenants.t, STAFF);
  const pinned = await createWorkspace(tenants.t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
  await addMember(tenants.t, pinned, tenants.alice, "editor", staff);
  await addMember(tenants.t, pinned, tenants.bob, "editor", staff);
  return tenants;
}

describe("the Lab's onboarding map", () => {
  test("counts for a developer only, never a person", async () => {
    const { t, alice } = await labWorld();
    expect((await post(t, "/agent-texts/lab-onboarding", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-onboarding", {})).body).toEqual({ status: "bad_request" });
    await t.run(async (ctx) => {
      await recordOnboarding(ctx, alice, { kind: "step", name: "about_you", outcome: "skipped" });
      await recordOnboarding(ctx, alice, { kind: "connect", name: "gmail", outcome: "started" });
    });
    const answer = await post(t, "/agent-texts/lab-onboarding", { accessToken: ACCESS_A, days: 7 });
    expect(answer.body?.status).toBe("ok");
    const funnel = answer.body?.funnel as Record<string, any>;
    expect(funnel.days).toBe(7);
    expect(funnel.left).toBe(0);
    expect(funnel.steps.about_you.skipped).toBe(1);
    expect(funnel.connects.gmail.started).toBe(1);
    expect(Object.values(funnel.rungs.now as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(funnel.people);
    // Counts and codes only: no account id anywhere in the answer.
    expect(JSON.stringify(funnel)).not.toContain(alice);
  });
});

describe("the usage export and the account's own rows", () => {
  test("the export carries events and rungs by account id, for the gateway to MAC", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    await createWorkspace(t, ada, "ada", { kind: "personal" });
    await t.run((ctx) => recordOnboarding(ctx, ada, { kind: "step", name: "gmail", outcome: "skipped" }));
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: Date.now() - DAY });
    expect(exported.onboarding.events.map((e) => [e.userId, e.kind, e.name, e.outcome])).toEqual([[ada, "step", "gmail", "skipped"]]);
    expect(exported.onboarding.rungs).toEqual([expect.objectContaining({ userId: ada, now: "a", day1: null, day7: null, has: [], lastText: null })]);
  });

  test("an account's events go with it", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    await t.run(async (ctx) => {
      await recordOnboarding(ctx, ada, { kind: "step", name: "about_you", outcome: "done" });
      await recordOnboarding(ctx, ada, { kind: "connect", name: "gmail", outcome: "started" });
      await recordOnboarding(ctx, ada, { kind: "fact", name: "real_asks", value: 1 });
      await deletePersonalRows(ctx, ada);
    });
    expect(await t.run((ctx) => ctx.db.query("texOnboardingEvents").collect())).toEqual([]);
  });
});

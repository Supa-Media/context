import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";
import { asUser } from "./fixtures.helpers";
import { JEV_FEATURES } from "../functions/lib/jev/features";
import { BACKGROUND_TURNS_PER_DAY, utcDay } from "../functions/lib/jev/meter";
import { BUILTIN_FEATURE } from "../functions/builtinModel";
import { DAILY, DAILY_TEXT, due, makeDue, routineFixture, signal } from "./routines.helpers";

/**
 * THE BUILT-IN MODEL'S GATE AND METER.
 *
 * "Premium, capped" (decided by the owner, 2026-10-06): a texting grant with no
 * model account of its own may spend ours only on a paying workspace, only up to
 * the daily cap, and only while the switch is on. Every path is driven through
 * the real `/gateway/builtin-model` route with a real texting grant.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550100";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, { paying = true, slug = "ada" } = {}) {
  const userId = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  if (paying) {
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.insert("workspacePlans", { workspaceId, managedStorage: false, fastSearch: true, status: "active", createdAt: now, updatedAt: now }),
    );
  }
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
  await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
  const opened = await agentPost(t, "/agent-texts/session", { phone: PHONE });
  return { userId, workspaceId, accessToken: opened.accessToken as string };
}

async function ask(t: T, accessToken: string, expectedWorkspaceId: string | null = null) {
  const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId });
  return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
}

async function report(t: T, accessToken: string, body: Record<string, unknown>) {
  const response = await gatewayPost(t, "/gateway/builtin-model/usage", { accessToken, expectedWorkspaceId: null, ...body });
  return (JSON.parse(await response.text()) as { recorded: boolean }).recorded;
}

async function usage(t: T, workspaceId: Id<"workspaces">) {
  return await t.run((ctx) =>
    ctx.db
      .query("jevUsage")
      .withIndex("by_day_feature_workspace", (q) =>
        q.eq("day", utcDay(Date.now())).eq("feature", BUILTIN_FEATURE).eq("workspaceId", workspaceId),
      )
      .unique(),
  );
}

describe("who may use it", () => {
  test("a Premium texter may, and the turn is counted before anything is spent", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
    expect(await ask(t, accessToken)).toEqual({ allowed: true, remaining: cap - 1 });
    expect((await usage(t, workspaceId))?.calls).toBe(1);
  });

  test("a free texter may too, under the same 500 a day (Tex is free, 2026-10-17; 500 since 2026-10-31)", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    expect(JEV_FEATURES.assistant.dailyCallsFree).toBe(500);
    expect(await ask(t, accessToken)).toEqual({ allowed: true, remaining: 499 });
    expect((await usage(t, workspaceId))?.calls).toBe(1);
  });

  test("a free texter's 501st turn of the day is refused as the daily cap, and counted", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    await t.run(async (ctx) => {
      await ctx.db.insert("jevUsage", {
        day: utcDay(Date.now()), feature: BUILTIN_FEATURE, workspaceId,
        calls: 499, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now(),
      });
    });
    expect(await ask(t, accessToken)).toEqual({ allowed: true, remaining: 0 });
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "daily_cap" });
    expect((await usage(t, workspaceId))?.refused).toBe(1);
  });

  test("a grant for any other client is refused, whatever its plan", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await t.run(async (ctx) => {
      // A second, ordinary client: the same row under another id.
      const client = (await ctx.db.query("oauthClients").collect())[0]!;
      const { _id, _creationTime, ...fields } = client;
      await ctx.db.insert("oauthClients", { ...fields, clientId: "some_mcp_client" });
      const grants = await ctx.db.query("oauthGrants").collect();
      for (const grant of grants) await ctx.db.patch(grant._id, { clientId: "some_mcp_client" });
    });
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "not_texts" });
    expect(await usage(t, workspaceId)).toBeNull();
  });

  test("an unknown token, a malformed body and someone else's workspace are all null", async () => {
    const t = setupTest();
    const { accessToken } = await texter(t);
    const other = await createUser(t, "bo@example.invalid");
    const otherWorkspace = await createWorkspace(t, other, "bo-studio", { kind: "shared" });
    expect(await ask(t, "cat_not-a-real-token")).toBeNull();
    expect(await ask(t, accessToken, otherWorkspace)).toBeNull();
    const malformed = await gatewayPost(t, "/gateway/builtin-model", { accessToken: 42 });
    expect(JSON.parse(await malformed.text())).toEqual({ verdict: null });
  });

  test("the switch turns it off for everyone", async () => {
    const t = setupTest();
    const { accessToken } = await texter(t);
    await t.run((ctx) => ctx.db.insert("jevSwitches", { feature: BUILTIN_FEATURE, off: true, updatedAt: Date.now() }));
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "switched_off" });
  });

  test("the daily cap stops it", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
    await t.run(async (ctx) => {
      const day = utcDay(Date.now());
      await ctx.db.insert("jevUsage", {
        day, feature: BUILTIN_FEATURE, workspaceId,
        calls: cap - 1, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now(),
      });
    });
    expect(await ask(t, accessToken)).toEqual({ allowed: true, remaining: 0 });
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "daily_cap" });
  });

  test("the route needs the gateway's secret", async () => {
    const t = setupTest();
    const { accessToken } = await texter(t);
    const response = await t.fetch("/gateway/builtin-model", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
      body: JSON.stringify({ accessToken, expectedWorkspaceId: null }),
    });
    expect(response.status).toBe(401);
  });
});

describe("the meter", () => {
  test("a finished turn's tokens are priced from the model's own counts", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(await report(t, accessToken, { inputTokens: 1_000_000, outputTokens: 100_000, ms: 900 })).toBe(true);
    const row = await usage(t, workspaceId);
    expect(row?.tokens).toBe(1_100_000);
    // GLM-4.7 Flash: $0.06 in, $0.40 out per million.
    expect(row?.costMicroUsd).toBe(60_000 + 40_000);
    expect(row?.calls).toBe(1);
  });

  test("tokens read by the decision model are priced at its own rate", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(await report(t, accessToken, { inputTokens: 0, outputTokens: 0, decisionTokens: 1_000_000, ms: 5 })).toBe(true);
    const row = await usage(t, workspaceId);
    expect(row?.tokens).toBe(1_000_000);
    // Clef: $0.24 per million read, not GLM's $0.06.
    expect(row?.costMicroUsd).toBe(240_000);
  });

  test("a failed turn still counts once against the cap", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    await report(t, accessToken, { inputTokens: 10, outputTokens: 0, failed: true, ms: 5 });
    const row = await usage(t, workspaceId);
    expect((row?.calls ?? 0) + (row?.failed ?? 0)).toBe(1);
    expect(row?.failed).toBe(1);
  });

  test("absurd counts are clamped rather than billed", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await report(t, accessToken, { inputTokens: 1e15, outputTokens: -5, decisionTokens: 1e15, ms: Number.NaN });
    expect((await usage(t, workspaceId))?.tokens).toBe(4_000_000);
  });

  test("an unknown token records nothing", async () => {
    const t = setupTest();
    const { workspaceId } = await texter(t);
    expect(await report(t, "cat_not-a-real-token", { inputTokens: 5, outputTokens: 5 })).toBe(false);
    expect(await usage(t, workspaceId)).toBeNull();
  });
});

describe("the meter prices by model", () => {
  test("Haiku 5.5 is priced per model, with cache reads and writes at their own rates", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(
      await report(t, accessToken, {
        model: "anthropic/claude-haiku-5-5",
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 200_000,
        ms: 900,
      }),
    ).toBe(true);
    const row = await usage(t, workspaceId);
    // $0.10 in, $0.50 out, $0.01 cache read, $0.125 cache write, per million.
    expect(row?.costMicroUsd).toBe(100_000 + 50_000 + 10_000 + 25_000);
    // Cache tokens are real tokens, and already priced above, so not at Clef's rate.
    expect(row?.tokens).toBe(2_300_000);
  });

  test("cache tokens on GLM are priced at GLM's cache rate, not Clef's", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(
      await report(t, accessToken, {
        model: "@cf/zai-org/glm-4.7-flash",
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 1_000_000,
        ms: 5,
      }),
    ).toBe(true);
    // $0.06 in, $0.40 out, $0.06 cache read, $0.06 cache write.
    expect((await usage(t, workspaceId))?.costMicroUsd).toBe(60_000 + 40_000 + 60_000 + 60_000);
  });

  test("an unknown model is priced at GLM's rates, as before", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(await report(t, accessToken, { model: "some/other-model", inputTokens: 1_000_000, outputTokens: 0, ms: 5 })).toBe(true);
    expect((await usage(t, workspaceId))?.costMicroUsd).toBe(60_000);
  });

  test("an old caller that sends no cache or model fields is still accepted and priced as GLM", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(await report(t, accessToken, { inputTokens: 1_000_000, outputTokens: 100_000, decisionTokens: 1_000_000, ms: 9 })).toBe(true);
    const row = await usage(t, workspaceId);
    expect(row).toMatchObject({ tokens: 2_100_000, costMicroUsd: 60_000 + 40_000 + 240_000 });
  });

  test("a malformed model string is ignored and the turn is priced as GLM", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    expect(await report(t, accessToken, { model: "bad model name; drop", inputTokens: 1_000_000, outputTokens: 0, ms: 5 })).toBe(true);
    expect(await report(t, accessToken, { model: 42, inputTokens: 1_000_000, outputTokens: 0, ms: 5 })).toBe(true);
    expect((await usage(t, workspaceId))?.costMicroUsd).toBe(120_000);
  });

  test("a model string over 128 characters is ignored", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    await ask(t, accessToken);
    await report(t, accessToken, { model: "a".repeat(129), inputTokens: 1_000_000, outputTokens: 0, ms: 5 });
    expect((await usage(t, workspaceId))?.costMicroUsd).toBe(60_000);
  });
});

describe("a routine", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Sabotage: `BUILTIN_CLIENTS` without the routines client → this fails with
  // `{ allowed: false, reason: "not_texts" }`.
  test("may use it on a paying workspace, counted against that workspace's cap", async () => {
    const f = await routineFixture();
    const now = Date.now();
    await f.t.run((ctx) =>
      ctx.db.insert("workspacePlans", { workspaceId: f.workspaceId, managedStorage: false, fastSearch: true, status: "active", createdAt: now, updatedAt: now }),
    );
    f.backend.seed(DAILY, DAILY_TEXT);
    await signal(f.t, { workspaceId: f.workspaceId, userId: f.editor, paths: [DAILY] });
    await makeDue(f.t, f.workspaceId, DAILY);
    const [run] = await due(f.t);
    const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
    expect(await ask(f.t, run!.accessToken)).toEqual({ allowed: true, remaining: cap - 1 });
    expect(await report(f.t, run!.accessToken, { inputTokens: 10, outputTokens: 10, ms: 5 })).toBe(true);
    expect(await usage(f.t, f.workspaceId)).toMatchObject({ calls: 1, tokens: 20 });
  }, 20_000);
});

/**
 * A background job's turns are not counted against the person's cap (the
 * owner, 2026-10-31: three restarted jobs used up the day's 100 in five
 * minutes, and every text after was refused). Sabotage: drop `background`
 * from `countTurn`'s call in `startBuiltinTurn` and "a job's part runs past
 * the cap" fails; drop `charged.chat` and "a routine's grant can't claim it"
 * fails; drop the ceiling in `gate` and "held to its own ceiling" fails.
 */
describe("a background job's turns", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function askBackground(t: T, accessToken: string) {
    const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId: null, background: true });
    return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
  }

  async function usedUp(t: T, workspaceId: Id<"workspaces">, fields: { calls?: number; background?: number }) {
    await t.run((ctx) =>
      ctx.db.insert("jevUsage", {
        day: utcDay(Date.now()), feature: BUILTIN_FEATURE, workspaceId,
        calls: 0, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now(), ...fields,
      }),
    );
  }

  test("a job's part runs past the cap, counted apart and never in calls", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    await usedUp(t, workspaceId, { calls: 500 });
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "daily_cap" });
    expect(await askBackground(t, accessToken)).toMatchObject({ allowed: true });
    expect(await usage(t, workspaceId)).toMatchObject({ calls: 500, background: 1, refused: 1 });
  });

  test("a job's turns leave the person's own cap where it was", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    for (let i = 0; i < 5; i++) await askBackground(t, accessToken);
    expect(await ask(t, accessToken)).toEqual({ allowed: true, remaining: 499 });
    expect(await usage(t, workspaceId)).toMatchObject({ calls: 1, background: 5 });
  });

  test("a failed job turn moves nothing on the cap, and is still priced", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    await askBackground(t, accessToken);
    expect(await report(t, accessToken, { inputTokens: 1_000_000, outputTokens: 0, failed: true, ms: 5, background: true })).toBe(true);
    expect(await usage(t, workspaceId)).toMatchObject({ calls: 0, failed: 0, background: 1, costMicroUsd: 60_000 });
  });

  test("held to its own ceiling", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t, { paying: false });
    await usedUp(t, workspaceId, { background: BACKGROUND_TURNS_PER_DAY });
    expect(await askBackground(t, accessToken)).toEqual({ allowed: false, reason: "daily_cap" });
  });

  test("the switch still stops it", async () => {
    const t = setupTest();
    const { accessToken } = await texter(t);
    await t.run((ctx) => ctx.db.insert("jevSwitches", { feature: BUILTIN_FEATURE, off: true, updatedAt: Date.now() }));
    expect(await askBackground(t, accessToken)).toEqual({ allowed: false, reason: "switched_off" });
  });

  test("a routine's grant can't claim it: its turn is counted against the cap", async () => {
    const f = await routineFixture();
    f.backend.seed(DAILY, DAILY_TEXT);
    await signal(f.t, { workspaceId: f.workspaceId, userId: f.editor, paths: [DAILY] });
    await makeDue(f.t, f.workspaceId, DAILY);
    const [run] = await due(f.t);
    await askBackground(f.t, run!.accessToken);
    expect(await usage(f.t, f.workspaceId)).toMatchObject({ calls: 1 });
    expect((await usage(f.t, f.workspaceId))?.background).toBeUndefined();
  }, 20_000);
});

/**
 * Try it, on the AI tab (the owner, 2026-10-16): a console grant may spend the
 * built-in model only when the gateway's Try it route asks **and** its person
 * can edit `@context-lc`. Sabotage: drop the role check in `editsAiNotes` and
 * "a console grant of a member of @context-lc is refused" fails; drop the
 * `tryIt` condition and "an ordinary console turn is still refused" fails.
 */
describe("Try it on the AI tab", () => {
  async function consoleGrant(t: T, role: "owner" | "editor" | "member" | null) {
    const userId = await createUser(t, "tryer@example.invalid");
    const workspaceId = await createWorkspace(t, userId, "tryer", { kind: "personal" });
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.insert("workspacePlans", { workspaceId, managedStorage: false, fastSearch: true, status: "active", createdAt: now, updatedAt: now }),
    );
    if (role !== null) {
      const founder = await createUser(t, "founder@example.invalid");
      const pinned = await createWorkspace(t, founder, "context-lc", { kind: "shared" });
      await addMember(t, pinned, userId, role);
    }
    const minted = (await asUser(t, userId).action(api.functions.agentGrant.mintConsoleGrant, { workspaceId: workspaceId as never })) as {
      accessToken: string;
    };
    return { workspaceId, accessToken: minted.accessToken };
  }

  async function tryIt(t: T, accessToken: string) {
    const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId: null, tryIt: true });
    return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
  }

  test("an editor of @context-lc may, counted on their own workspace", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await consoleGrant(t, "editor");
    const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
    expect(await tryIt(t, accessToken)).toEqual({ allowed: true, remaining: cap - 1 });
    expect((await usage(t, workspaceId))?.calls).toBe(1);
    expect(await report(t, accessToken, { inputTokens: 10, outputTokens: 5, failed: false, ms: 1, tryIt: true })).toBe(true);
  });

  test("a console grant of a member of @context-lc is refused", async () => {
    const t = setupTest();
    const { accessToken } = await consoleGrant(t, "member");
    expect(await tryIt(t, accessToken)).toEqual({ allowed: false, reason: "not_texts" });
  });

  test("a console grant of somebody outside @context-lc is refused", async () => {
    const t = setupTest();
    const { accessToken } = await consoleGrant(t, null);
    expect(await tryIt(t, accessToken)).toEqual({ allowed: false, reason: "not_texts" });
  });

  /**
   * Tex in a note's comments (the owner, 2026-11-20): the gateway's note-run route may spend on the app's own grant,
   * metered on its workspace. Sabotage: drop the `noteRun` branch in `chargedWorkspace` and the first test fails; drop
   * its client check and "another client's note run is refused" fails.
   */
  async function noteRun(t: T, accessToken: string) {
    const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId: null, noteRun: true });
    return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
  }

  test("a note run on the app's own grant may, counted on its own workspace, anybody's", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await consoleGrant(t, null);
    const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
    expect(await noteRun(t, accessToken)).toEqual({ allowed: true, remaining: cap - 1 });
    expect((await usage(t, workspaceId))?.calls).toBe(1);
    expect(await report(t, accessToken, { inputTokens: 10, outputTokens: 5, failed: false, ms: 1, noteRun: true })).toBe(true);
    expect(await report(t, accessToken, { inputTokens: 10, outputTokens: 5, failed: false, ms: 1 })).toBe(false);
  });

  test("another client's note run is refused", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await consoleGrant(t, null);
    await t.run(async (ctx) => {
      const client = (await ctx.db.query("oauthClients").collect())[0]!;
      const { _id, _creationTime, ...fields } = client;
      await ctx.db.insert("oauthClients", { ...fields, clientId: "some_mcp_client" });
      for (const grant of await ctx.db.query("oauthGrants").collect()) await ctx.db.patch(grant._id, { clientId: "some_mcp_client" });
    });
    expect(await noteRun(t, accessToken)).toEqual({ allowed: false, reason: "not_texts" });
    expect(await usage(t, workspaceId)).toBeNull();
  });

  test("an ordinary console turn is still refused, editor or not", async () => {
    const t = setupTest();
    const { accessToken } = await consoleGrant(t, "editor");
    expect(await ask(t, accessToken)).toEqual({ allowed: false, reason: "not_texts" });
    expect(await report(t, accessToken, { inputTokens: 10, outputTokens: 5, failed: false, ms: 1 })).toBe(false);
  });
});

describe("a run's share of its week, for Tex's note mail", () => {
  async function share(t: T, accessToken: string, parts: unknown) {
    const response = await gatewayPost(t, "/gateway/builtin-model/share", { accessToken, expectedWorkspaceId: null, parts });
    return (JSON.parse(await response.text()) as { share: unknown }).share;
  }

  test("is the run's priced spend as a whole percent of the last 7 days, which already hold it", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await texter(t);
    const part = { model: "anthropic/claude-haiku-5-5", input: 100_000, output: 20_000, cacheRead: 0, cacheWrite: 0 };
    // Nothing metered yet: the run is the whole week.
    expect(await share(t, accessToken, [part])).toEqual({ used: 100 });
    // The run's own rounds metered, and an earlier day's spend three times as large: a quarter.
    await report(t, accessToken, { inputTokens: 100_000, outputTokens: 20_000, model: part.model, failed: false, ms: 1 });
    const today = (await usage(t, workspaceId))!.costMicroUsd;
    await t.run((ctx) =>
      ctx.db.insert("jevUsage", { day: utcDay(Date.now() - 3 * 86_400_000), feature: BUILTIN_FEATURE, workspaceId, calls: 1, failed: 0, refused: 0, questions: 0, tokens: 0, ms: 0, costMicroUsd: 3 * today, updatedAt: Date.now() }),
    );
    expect(await share(t, accessToken, [part])).toEqual({ used: 25 });
    // A day older than the week is not in it.
    await t.run((ctx) =>
      ctx.db.insert("jevUsage", { day: utcDay(Date.now() - 9 * 86_400_000), feature: BUILTIN_FEATURE, workspaceId, calls: 1, failed: 0, refused: 0, questions: 0, tokens: 0, ms: 0, costMicroUsd: 100 * today, updatedAt: Date.now() }),
    );
    expect(await share(t, accessToken, [part])).toEqual({ used: 25 });
  });

  test("is 0 when nothing was spent, and null for a token that may not spend", async () => {
    const t = setupTest();
    const { accessToken } = await texter(t);
    expect(await share(t, accessToken, [{ model: "anthropic/claude-haiku-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }])).toEqual({ used: 0 });
    expect(await share(t, "cat_not_a_real_token_0000000000", [{ model: "x", input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }])).toBeNull();
    expect(await share(t, accessToken, "not a list")).toBeNull();
  });
});

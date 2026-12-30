import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { BOT_RUN_FEATURE, BUILTIN_FEATURE } from "../functions/builtinModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { BOT_RUN_GRANT_TTL_MS } from "../functions/lib/botRunGrants";
import { hashToken } from "../functions/lib/crypto";
import { JEV_FEATURES } from "../functions/lib/jev/features";
import { utcDay } from "../functions/lib/jev/meter";
import { api } from "../_generated/api";
import { asUser, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * A bot's run on Tex spends the built-in model on its own person (SUPA-367): their personal workspace's meter,
 * whichever workspace the bot works in. What must not: a run whose grant ended or expired, a grant asked for as another
 * workspace's, and a helper's. Every value is fake.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): charging `turn.workspaceId` fails "counted once on the
 * person's own workspace"; dropping the helper check fails "a helper of the bot's starts nothing".
 * 2026-12-25: giving `botRun` a cap of 500, or counting it as `assistant`, fails "is stopped by no count of turns".
 */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Nora, staff, whose bot works in the shared `supa`; Ana edits there with a bot of her own and is not staff. */
async function world() {
  vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "nora@example.invalid");
  const t = setupTest();
  const nora = await createUser(t, "nora@example.invalid");
  const noraHome = await createWorkspace(t, nora, "nora", { kind: "personal" });
  const supa = await createWorkspace(t, nora, "supa", { kind: "shared" });
  return { t, nora, noraHome, supa };
}
async function runOf(t: TestConvex, workspaceId: string, owner = "@nora", extra: Record<string, unknown> = {}) {
  const response = await gatewayPost(t, "/gateway/bots/run-grant", { workspaceId, owner, bot: "finance", botName: "Finance", ...extra });
  return (JSON.parse(await response.text()) as { grant: { accessToken: string } }).grant.accessToken;
}
async function start(t: TestConvex, accessToken: string, expectedWorkspaceId: string | null, extra: Record<string, unknown> = {}) {
  const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId, ...extra });
  return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
}
/** The token of the person's own texting grant, made as linking a phone and texting make it. */
async function textingToken(t: TestConvex, userId: Id<"users">) {
  const post = async (path: string, body: unknown) => {
    const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer test-agent-worker-secret-not-a-real-one" }, body: JSON.stringify(body) });
    return JSON.parse(await response.text()) as Record<string, unknown>;
  };
  const phone = "+15555550142";
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  await post("/agent-texts/link", { phone, code });
  return (await post("/agent-texts/session", { phone })).accessToken as string;
}
async function calls(t: TestConvex, workspaceId: Id<"workspaces">, feature: typeof BUILTIN_FEATURE | typeof BOT_RUN_FEATURE = BOT_RUN_FEATURE) {
  const row = await t.run((ctx) =>
    ctx.db.query("jevUsage").withIndex("by_day_feature_workspace", (q) => q.eq("day", utcDay(Date.now())).eq("feature", feature).eq("workspaceId", workspaceId)).unique(),
  );
  return row?.calls ?? 0;
}

describe("a bot's run on Tex", () => {
  test("is counted once on the person's own workspace, never the one the bot works in", async () => {
    const { t, noraHome, supa } = await world();
    const run = await runOf(t, supa);
    expect(await start(t, run, supa)).toMatchObject({ allowed: true });
    expect(await start(t, run, supa, { round: true })).toMatchObject({ allowed: true });
    expect([await calls(t, noraHome), await calls(t, supa)]).toEqual([1, 0]);
    // Said to be a background job, it is counted all the same: only a chat's grant is believed.
    expect(await start(t, await runOf(t, supa), supa, { background: true })).toMatchObject({ allowed: true });
    expect(await calls(t, noraHome)).toBe(2);
  });

  test("a lost acknowledgment cannot repeat usage or substitute for a start or a live grant", async () => {
    const { t, noraHome, supa } = await world();
    const run = await runOf(t, supa);
    const report = async (accessToken: string, botReport: string, expectedWorkspaceId = supa) => {
      const response = await gatewayPost(t, "/gateway/builtin-model/usage", { accessToken, expectedWorkspaceId, inputTokens: 40, botReport });
      return (await response.json() as { recorded: boolean }).recorded;
    };
    const one = "a".repeat(64);
    expect(await report(run, one)).toBe(true);
    expect(await report(run, one)).toBe(true);
    expect(await report(run, one, noraHome)).toBe(false);
    expect(await report(run, "bad")).toBe(false);
    expect(await start(t, run, supa, { round: true })).toMatchObject({ allowed: true });
    expect(await calls(t, noraHome)).toBe(1);
    expect(await report(run, "b".repeat(64))).toBe(true);
    expect(await report(await runOf(t, supa), one)).toBe(true);
    const rows = await t.run((ctx) => ctx.db.query("jevUsage").collect());
    expect(rows.find((row) => row.workspaceId === noraHome && row.feature === BOT_RUN_FEATURE)?.tokens).toBe(120);
  });

  test("is stopped by no count of turns, and none of them counts as one of the person's texts", async () => {
    const { t, noraHome, supa } = await world();
    const spent = (feature: typeof BUILTIN_FEATURE | typeof BOT_RUN_FEATURE, used: number) =>
      t.run((ctx) =>
        ctx.db.insert("jevUsage", { day: utcDay(Date.now()), feature, workspaceId: noraHome, calls: used, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now() }),
      );
    // A day's texts all used: her bots go on, and none of their turns is counted as a text.
    await spent(BUILTIN_FEATURE, JEV_FEATURES.assistant.dailyCallsPerWorkspace);
    const run = await runOf(t, supa);
    expect(await start(t, run, supa, { round: true })).toMatchObject({ allowed: true });
    expect([await calls(t, noraHome), await calls(t, noraHome, BUILTIN_FEATURE)]).toEqual([1, JEV_FEATURES.assistant.dailyCallsPerWorkspace]);
    // However many her bots have run today. Nora pays for no plan.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("jevUsage").withIndex("by_day_feature_workspace", (q) => q.eq("day", utcDay(Date.now())).eq("feature", BOT_RUN_FEATURE).eq("workspaceId", noraHome)).unique();
      await ctx.db.patch(row!._id, { calls: 1_000_000, failed: 1_000 });
    });
    expect(await start(t, await runOf(t, supa), supa)).toMatchObject({ allowed: true });
    expect(await start(t, await runOf(t, supa), supa, { round: true })).toMatchObject({ allowed: true });
    expect(await calls(t, noraHome), "counted all the same").toBe(1_000_002);
  });

  test("is refused for another workspace, after it ends and after it expires", async () => {
    const { t, noraHome, supa } = await world();
    const run = await runOf(t, supa);
    expect(await start(t, run, noraHome)).toBeNull();
    const ending = await runOf(t, supa);
    await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: supa, owner: "@nora", bot: "finance", hashedAccessTokens: [await hashToken(ending)] });
    expect(await start(t, ending, supa)).toBeNull();
    expect(await start(t, run, supa), "its other run goes on").toMatchObject({ allowed: true });
    vi.useFakeTimers({ now: Date.now() + BOT_RUN_GRANT_TTL_MS + 1000, toFake: ["Date"] });
    expect(await start(t, run, supa, { round: true })).toBeNull();
  });

  test("a helper of the bot's starts nothing and counts nothing, asked any way", async () => {
    const { t, noraHome, supa } = await world();
    const helper = await runOf(t, supa, "@nora", { helper: true });
    for (const extra of [{}, { round: true }, { background: true }, { tryIt: true }, { noteRun: true }]) {
      expect(await start(t, helper, supa, extra)).toEqual({ allowed: false, reason: "not_texts" });
    }
    expect([await calls(t, noraHome), await calls(t, supa)]).toEqual([0, 0]);
  });

  test("the switch `botRun` stops her bots and leaves her own texts, `assistant` the other way round, and `*` stops both", async () => {
    const { t, nora, noraHome, supa } = await world();
    const text = await textingToken(t, nora);
    const run = await runOf(t, supa);
    const flip = (feature: string, off: boolean) => asUser(t, nora).mutation(api.functions.admin.setJevSwitch, { feature, off });
    const allowed = async () => {
      const [bot, going, person] = [await start(t, await runOf(t, supa), supa), await start(t, run, supa, { round: true }), await start(t, text, noraHome)];
      return [bot, going, person].map((verdict) => (verdict as { allowed: boolean }).allowed);
    };
    expect(await allowed()).toEqual([true, true, true]);
    await flip(BOT_RUN_FEATURE, true);
    expect(await start(t, await runOf(t, supa), supa)).toEqual({ allowed: false, reason: "switched_off" });
    expect((await allowed())[2], "her own texts go on").toBe(true);
    await flip(BOT_RUN_FEATURE, false);
    await flip(BUILTIN_FEATURE, true);
    expect(await allowed()).toEqual([true, true, false]);
    await flip(BUILTIN_FEATURE, false);
    await flip("*", true);
    expect(await start(t, await runOf(t, supa), supa)).toMatchObject({ allowed: false });
    expect(await start(t, text, noraHome)).toMatchObject({ allowed: false });
  });
});

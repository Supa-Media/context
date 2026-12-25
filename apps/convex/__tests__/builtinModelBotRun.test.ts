import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { BUILTIN_FEATURE } from "../functions/builtinModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { BOT_RUN_GRANT_TTL_MS } from "../functions/lib/botRunGrants";
import { hashToken } from "../functions/lib/crypto";
import { JEV_FEATURES } from "../functions/lib/jev/features";
import { utcDay } from "../functions/lib/jev/meter";
import { createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * A bot's run on Tex spends the built-in model on its own person (SUPA-367): their personal workspace's cap and meter,
 * whichever workspace the bot works in. What must not: a run whose grant ended or expired, a grant asked for as another
 * workspace's, and any bot at all while `bots.on-tex` is off for its person. Every value is fake.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): charging `turn.workspaceId` fails "counted once on the
 * person's own workspace"; dropping the flag check fails "off, a bot's run is refused".
 */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Nora, staff, whose bot works in the shared `supa`; Ana edits there with a bot of her own and is not staff. */
async function world({ on = true } = {}) {
  vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "nora@example.invalid");
  const t = setupTest();
  const nora = await createUser(t, "nora@example.invalid");
  const noraHome = await createWorkspace(t, nora, "nora", { kind: "personal" });
  const supa = await createWorkspace(t, nora, "supa", { kind: "shared" });
  if (!on) await t.run((ctx) => ctx.db.insert("featureFlags", { flagId: "bots.on-tex", mode: "off", updatedAt: 0, updatedBy: nora }));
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
async function calls(t: TestConvex, workspaceId: Id<"workspaces">) {
  const row = await t.run((ctx) =>
    ctx.db.query("jevUsage").withIndex("by_day_feature_workspace", (q) => q.eq("day", utcDay(Date.now())).eq("feature", BUILTIN_FEATURE).eq("workspaceId", workspaceId)).unique(),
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
    // Said to be a background job, it is on the cap all the same: only a chat's grant is believed.
    expect(await start(t, await runOf(t, supa), supa, { background: true })).toMatchObject({ allowed: true });
    expect(await calls(t, noraHome)).toBe(2);
  });

  test("is held to the person's daily cap", async () => {
    const { t, noraHome, supa } = await world();
    await t.run((ctx) =>
      ctx.db.insert("jevUsage", { day: utcDay(Date.now()), feature: BUILTIN_FEATURE, workspaceId: noraHome, calls: JEV_FEATURES.assistant.dailyCallsPerWorkspace, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now() }),
    );
    expect(await start(t, await runOf(t, supa), supa, { round: true })).toEqual({ allowed: false, reason: "daily_cap" });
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

  test("off, a bot's run is refused as it was before", async () => {
    const { t, noraHome, supa } = await world({ on: false });
    expect(await start(t, await runOf(t, supa), supa)).toEqual({ allowed: false, reason: "not_texts" });
    expect([await calls(t, noraHome), await calls(t, supa)]).toEqual([0, 0]);
  });
});

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";
import { JEV_FEATURES } from "../functions/lib/jev/features";
import { utcDay } from "../functions/lib/jev/meter";
import { BUILTIN_FEATURE } from "../functions/builtinModel";

/**
 * A model round's own ask of the built-in model's gate (Finance's option (a)): each run is counted once, by
 * its access token. A round on a token its start already counted is allowed without a second count; a round with no
 * start is counted then, so it is on the daily cap; a job's check counts as a background turn.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550142";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T) {
  const userId = await createUser(t, "rounds@example.invalid");
  const workspaceId = await createWorkspace(t, userId, "rounds", { kind: "personal" });
  const now = Date.now();
  await t.run((ctx) => ctx.db.insert("workspacePlans", { workspaceId, managedStorage: false, fastSearch: true, status: "active", createdAt: now, updatedAt: now }));
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone: PHONE });
  await agentPost(t, "/agent-texts/link", { phone: PHONE, code });
  return { workspaceId, session: async () => (await agentPost(t, "/agent-texts/session", { phone: PHONE })).accessToken as string };
}

async function ask(t: T, accessToken: string, extra: Record<string, unknown> = {}) {
  const response = await gatewayPost(t, "/gateway/builtin-model", { accessToken, expectedWorkspaceId: null, ...extra });
  return (JSON.parse(await response.text()) as { verdict: unknown }).verdict;
}

async function usage(t: T, workspaceId: Id<"workspaces">) {
  return await t.run((ctx) =>
    ctx.db
      .query("jevUsage")
      .withIndex("by_day_feature_workspace", (q) => q.eq("day", utcDay(Date.now())).eq("feature", BUILTIN_FEATURE).eq("workspaceId", workspaceId))
      .unique(),
  );
}

async function nearCap(t: T, workspaceId: Id<"workspaces">) {
  const cap = JEV_FEATURES.assistant.dailyCallsPerWorkspace;
  await t.run((ctx) =>
    ctx.db.insert("jevUsage", { day: utcDay(Date.now()), feature: BUILTIN_FEATURE, workspaceId, calls: cap - 1, failed: 0, refused: 0, questions: 0, tokens: 0, costMicroUsd: 0, ms: 0, updatedAt: Date.now() }),
  );
}

describe("a model round on the daily cap", () => {
  test("a round without a start is counted, and refused once over the cap", async () => {
    const t = setupTest();
    const { workspaceId, session } = await texter(t);
    await nearCap(t, workspaceId);
    const first = await session();
    expect(await ask(t, first, { round: true })).toMatchObject({ allowed: true });
    expect((await usage(t, workspaceId))?.calls).toBe(JEV_FEATURES.assistant.dailyCallsPerWorkspace);
    // Its next round is the same run: no second count.
    expect(await ask(t, first, { round: true })).toMatchObject({ allowed: true });
    // Another run's round, with no start, is over the cap.
    const second = await session();
    expect(await ask(t, second, { round: true })).toEqual({ allowed: false, reason: "daily_cap" });
    expect((await usage(t, workspaceId))?.calls).toBe(JEV_FEATURES.assistant.dailyCallsPerWorkspace);
  });

  test("a start followed by its rounds counts once", async () => {
    const t = setupTest();
    const { workspaceId, session } = await texter(t);
    const token = await session();
    expect(await ask(t, token)).toMatchObject({ allowed: true });
    expect(await ask(t, token, { round: true })).toMatchObject({ allowed: true });
    expect(await ask(t, token, { round: true })).toMatchObject({ allowed: true });
    expect((await usage(t, workspaceId))?.calls).toBe(1);
  });

  test("a job's check round counts as a background turn, never on the person's cap", async () => {
    const t = setupTest();
    const { workspaceId, session } = await texter(t);
    const token = await session();
    expect(await ask(t, token, { round: true, background: true })).toMatchObject({ allowed: true });
    expect(await ask(t, token, { round: true, background: true })).toMatchObject({ allowed: true });
    expect(await usage(t, workspaceId)).toMatchObject({ calls: 0, background: 1 });
  });

  test("a refused start marks nothing, so its round is refused too", async () => {
    const t = setupTest();
    const { workspaceId, session } = await texter(t);
    await nearCap(t, workspaceId);
    await ask(t, await session());
    const late = await session();
    expect(await ask(t, late)).toEqual({ allowed: false, reason: "daily_cap" });
    expect(await ask(t, late, { round: true })).toEqual({ allowed: false, reason: "daily_cap" });
  });
});

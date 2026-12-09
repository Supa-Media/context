import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { toolStatsReport } from "../functions/lib/adminFns/texToolStats";
import { toolCallRowsOf } from "../functions/lib/adminFns/texToolCallRows";
import type { UsageExport } from "../functions/usagePeople";
import { createUser, createWorkspace, seedGrant, setupTest } from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import { TOOL_SHEETS, toolCallRows, toolDayRows } from "../../mcp/src/data/sync/usageToolCalls.js";

/**
 * STAGING TEX COUNTED APART IN THE TOOL FAILURE NUMBERS (Tex Worker, 2026-12-09, Tool failures cause D). Staging Tex
 * runs on production Context as one staff test persona (`TEX_STAGING_PERSONA`, `lib/stagingPersona.ts`), so its turns
 * and failures land in the same tables `tex_dev tool_stats` and `tex-tool-calls.csv` read. Its runs push edges on
 * purpose (draw_visual and notify failures were 4 of 4 staging on Dec 9), so both readings show staging apart:
 * `tool_stats` gains `staging` and `production` beside the unchanged headline, and each CSV row says `staging` 1 or 0.
 * The headline itself still counts both until Steve Jobs says to drop staging from it.
 *
 * A turn is staging's when it was recorded under the persona's workspace (every turn row already has it). A failure
 * row names nobody, so it is marked `staging: true` when it is recorded, from the grant that sent it.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record
 *
 *  1. `recordToolFailures` never marking `staging`. → "a failure sent under the persona's grant is marked staging"
 *     fails ([false, false]).
 *  2. `isStagingTurn` matching the persona's workspace instead of its grants. → "tool_stats shows staging apart" fails
 *     (the group home's turn counted as production: staging turns 1, calls 1).
 *  3. `toolCallRowsOf` writing every turn's row as 0. → "each CSV row says whether it is staging's" fails.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

afterEach(() => vi.unstubAllEnvs());

async function seed(now: number) {
  const t = setupTest();
  const ada = await createUser(t, "ada@example.invalid");
  const real = await createWorkspace(t, ada, "ada", { kind: "personal" });
  const realGrant = await seedGrant(t, real, ada, "context_texts", "refresh-ada", Date.now() + DAY);
  const tester = await createUser(t, "tester@example.invalid");
  const persona = await createWorkspace(t, tester, "tester", { kind: "personal" });
  const personaGrant = await seedGrant(t, persona, tester, "context_texts", "refresh-tester", Date.now() + DAY);
  const adaToken = await hashToken("ada-token");
  const personaToken = await hashToken("persona-token");
  await t.run(async (ctx) => {
    await ctx.db.patch(realGrant, { hashedAccessToken: adaToken });
    await ctx.db.patch(personaGrant, { hashedAccessToken: personaToken });
    await ctx.db.insert("oauthClients", { clientId: "context_texts", clientName: "Fake texts client", redirectUris: [], hashedClientSecret: null, tokenEndpointAuthMethod: "none", grantTypes: [], responseTypes: [], createdAt: Date.now() });
  });
  // A staging group chat's home: the persona's group grant answers there, so its turns carry that workspace.
  const home = await createWorkspace(t, tester, "staging-home", { kind: "shared" });
  const homeGrant = await seedGrant(t, home, tester, "context_texts", "refresh-tester-home", Date.now() + DAY);
  vi.stubEnv("TEX_STAGING_PERSONA", `${tester} ${persona}`);
  const turn = (workspaceId: typeof real, grantId: typeof realGrant, at: number, trace: Array<{ tool: string; ok: boolean }>) => ({
    workspaceId,
    grantId,
    client: "texts" as const,
    provider: "builtin",
    model: "@cf/fake/model",
    outcome: "answered" as const,
    at,
    ms: 1_000,
    modelMs: 800,
    toolMs: 200,
    rounds: 2,
    inputTokens: 100,
    outputTokens: 10,
    kind: "one" as const,
    trace: trace.map((entry) => ({ kind: "tool" as const, ...entry, ms: 10 })),
  });
  await t.run(async (ctx) => {
    // Production: three calls, one failed.
    await ctx.db.insert("agentTurns", turn(real, realGrant, now - 2 * HOUR, [{ tool: "fetch", ok: true }, { tool: "fetch", ok: false }, { tool: "search", ok: true }]));
    // Staging: two calls, both failed, one in the persona's 1:1 and one in its group chat's home.
    await ctx.db.insert("agentTurns", turn(persona, personaGrant, now - 3 * HOUR, [{ tool: "draw_visual", ok: false }]));
    await ctx.db.insert("agentTurns", { ...turn(home, homeGrant, now - 3 * HOUR, [{ tool: "notify", ok: false }]), kind: "group" as const });
    await ctx.db.insert("mcpToolFailures", { at: now - 2 * HOUR, day: "2026-12-09", kind: "one", tool: "fetch", cause: "refused", why: "No note at <path>." });
    await ctx.db.insert("mcpToolFailures", { at: now - 3 * HOUR, day: "2026-12-09", kind: "one", tool: "draw_visual", cause: "refused", why: "Words go inside <text>.", staging: true });
    await ctx.db.insert("mcpToolFailures", { at: now - 3 * HOUR, day: "2026-12-09", kind: "one", tool: "notify", cause: "refused", why: "Too long.", staging: true });
  });
  return { t, persona, real };
}

describe("staging Tex is counted apart in the tool failure numbers", () => {
  test("a failure sent under the persona's grant is marked staging; anyone else's is not", async () => {
    const { t } = await seed(Date.now());
    const failures = [{ tool: "draw_visual", cause: "refused", why: "A page block it could not draw." }];
    await t.mutation(internal.functions.mcpToolFailures.recordToolFailures, { hashedAccessToken: await hashToken("persona-token"), expectedWorkspaceId: null, kind: "one", failures });
    await t.mutation(internal.functions.mcpToolFailures.recordToolFailures, { hashedAccessToken: await hashToken("ada-token"), expectedWorkspaceId: null, kind: "one", failures });
    const rows = await t.run(async (ctx) => (await ctx.db.query("mcpToolFailures").collect()).filter((row) => row.why === "A page block it could not draw."));
    expect(rows.map((row) => row.staging ?? false).sort()).toEqual([false, true]);
  });

  test("tool_stats shows staging apart, and the headline is unchanged", async () => {
    const now = Date.now();
    const { t } = await seed(now);
    const stats = await t.run(async (ctx) => await toolStatsReport(ctx, 1, now));
    expect(stats.calls).toBe(5);
    expect(stats.failureSplit).toEqual({ total: 3, notThisTurn: 0, notHeld: 0, allowedFailed: 3, allowedCalls: 5 });
    expect(stats.staging).toEqual({ turns: 2, calls: 2, failuresTotal: 2, failureSplit: { total: 2, notThisTurn: 0, notHeld: 0, allowedFailed: 2, allowedCalls: 2 } });
    expect(stats.production).toEqual({ turns: 1, calls: 3, failuresTotal: 1, failureSplit: { total: 1, notThisTurn: 0, notHeld: 0, allowedFailed: 1, allowedCalls: 3 } });
  });

  test("with no persona set, nothing is staging's", async () => {
    const now = Date.now();
    const { t } = await seed(now);
    vi.stubEnv("TEX_STAGING_PERSONA", "");
    const stats = await t.run(async (ctx) => await toolStatsReport(ctx, 1, now));
    // The failures already marked at record time stay staging's; no turn is.
    expect(stats.staging?.turns).toBe(0);
    expect(stats.production?.turns).toBe(3);
  });

  test("each CSV row says whether it is staging's, and the daily sheet splits it out", async () => {
    const now = Date.now();
    const { t } = await seed(now);
    const exported: UsageExport = await t.query(internal.functions.usagePeople.exportRows, { since: now - 2 * DAY, toolsSince: now - 2 * DAY, at: now });
    const rows = toolCallRows(exported.toolCalls);
    expect(rows.map((row) => `${row.tool} ${row.allowed} ${row.failed} ${row.staging}`).sort()).toEqual([
      "draw_visual 0 1 1",
      "draw_visual 1 0 1",
      "fetch 0 1 0",
      "fetch 1 0 0",
      "fetch 1 0 0",
      "notify 0 1 1",
      "notify 1 0 1",
      "search 1 0 0",
    ]);
    expect(TOOL_SHEETS.toolCalls.columns.map((c) => c.name)).toContain("staging");

    const pure = toolCallRowsOf([{ _id: "t1", at: 5, staging: true, trace: [{ kind: "tool", tool: "fetch" }] }], [{ _id: "f1", at: 6, tool: "fetch", cause: "refused", why: "x", staging: true }]);
    expect(pure.map((row) => row.staging)).toEqual([1, 1]);

    const day = (hour: number) => Date.UTC(2026, 11, 8, hour);
    const held = [
      { id: "a", at: new Date(Date.UTC(2026, 11, 7, 23)).toISOString(), allowed: "1", failed: "0", staging: "0" },
      { id: "b", at: new Date(day(1)).toISOString(), allowed: "1", failed: "0", staging: "0" },
      { id: "c", at: new Date(day(2)).toISOString(), allowed: "0", failed: "1", staging: "0" },
      { id: "d", at: new Date(day(3)).toISOString(), allowed: "1", failed: "0", staging: "1" },
      { id: "e", at: new Date(day(4)).toISOString(), allowed: "0", failed: "1", staging: "1" },
    ];
    const [dec8] = toolDayRows(held, [], Date.UTC(2026, 11, 9, 12));
    expect(dec8).toEqual({ day: "2026-12-08", allowed_calls: "2", allowed_failed: "2", failure_rate: "1", staging_allowed_calls: "1", staging_allowed_failed: "1", production_failure_rate: "1" });
  });
});

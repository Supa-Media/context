import { describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { dayKey } from "../functions/lib/usage";
import { callsOf, connectorsOf, repliesOf, timingDatasets, timingQueries, usageTimings } from "../functions/lib/usagePeopleTimings";
import { createUser, createWorkspace, gatewayPost, seedGrant, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";

/**
 * THE CONTEXT USAGE SOURCE's control-plane half (`functions/usagePeople.ts`, `POST /gateway/usage/export`). A person's days are the
 * gateway's points, keyed by its MAC, never an account id (`usageCounts.test.ts`).
 *
 * Sabotage record (temporary local edits, reverted):
 * 3. `exportRows` keeping group turns: "only a person's own 1:1 texts count as texting" fails.
 * 4. The export route built with no gateway check: "the export is the gateway's alone" fails.
 * 5. `exportRows` keeping content reports: "bug reports are the sent ones, by reference and channel" fails.
 * 6. `markFeedbackAnswered` overwriting an answer, or `exportRows` without the answered lookup: "a report's first
 *    answer is stamped once ..." fails.
 */

const P1 = "0123456789abcdef";
const P2 = "fedcba9876543210";
const DAY = 86_400_000;

function turn(workspaceId: Id<"workspaces">, grantId: Id<"oauthGrants">, at: number, kind: "one" | "group" | "job", outcome: "answered" | "failed" = "answered") {
  return {
    workspaceId,
    grantId,
    client: "texts" as const,
    kind,
    provider: "builtin",
    model: "fake-model",
    outcome,
    at,
    ms: 1000,
    modelMs: 600,
    toolMs: 400,
    rounds: 1,
    inputTokens: 1,
    outputTokens: 1,
    trace: [{ kind: "model" as const, ok: true, ms: 600 }],
  };
}

describe("the export", () => {
  test("only a person's own 1:1 texts count as texting, by their personal workspace's owner", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const own = await createWorkspace(t, ada, "ada", { kind: "personal" });
    const team = await createWorkspace(t, ada, "crew-ada", { kind: "shared" });
    const grant = await seedGrant(t, own, ada, "context_texts", "hash-ada");
    const teamGrant = await seedGrant(t, team, ada, "context_texts", "hash-team");
    const now = Date.now();
    await t.run(async (ctx) => {
      await insertTurn(ctx, turn(own, grant, now - 3000, "one"));
      await insertTurn(ctx, turn(own, grant, now - 2000, "one", "failed"));
      await insertTurn(ctx, turn(own, grant, now - 1000, "group"));
      await insertTurn(ctx, turn(own, grant, now - 500, "job"));
      await insertTurn(ctx, turn(team, teamGrant, now - 400, "one"));
    });
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY });
    expect(out.texts).toEqual([
      { at: now - 3000, userId: ada, outcome: "answered" },
      { at: now - 2000, userId: ada, outcome: "failed" },
    ]);
    expect(out.signups.map((row: { userId: string }) => row.userId)).toEqual([ada]);
    expect(out.cut).toBe(false);
  });

  test("bug reports are the sent ones, by reference and channel, never a report about content or one still sending", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const now = Date.now();
    const receipt = (n: number, extra: Record<string, unknown>) => ({ userId: ada, clientReportId: `c${n}`, eventId: String(n).repeat(32), state: "sent" as const, createdAt: now - n * 1000, ...extra });
    await t.run(async (ctx) => {
      await ctx.db.insert("feedbackReceipts", receipt(1, { channel: "tex" }));
      await ctx.db.insert("feedbackReceipts", receipt(2, { channel: "app" }));
      await ctx.db.insert("feedbackReceipts", receipt(3, { channel: "content" }));
      await ctx.db.insert("feedbackReceipts", receipt(4, { channel: "agent", state: "sending" }));
      await ctx.db.insert("feedbackReceipts", receipt(5, {}));
      await ctx.db.insert("feedbackReceipts", receipt(6, { channel: "tex-group", createdAt: now - 10 * DAY }));
    });
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY });
    expect(out.bugs).toEqual([
      { at: now - 2000, userId: ada, channel: "app", reference: "2".repeat(32) },
      { at: now - 1000, userId: ada, channel: "tex", reference: "1".repeat(32) },
    ]);
    // The bug sheet's own first run reaches back further than the others'.
    const back = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY, bugsSince: now - 30 * DAY });
    expect(back.bugs.map((row: { channel: string }) => row.channel)).toEqual(["tex-group", "app", "tex"]);
  });

  test("a person's days are the rows from before and the gateway's points since, one a day", async () => {
    const t = setupTest();
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "t");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_ACCOUNT_ID", "0".repeat(32));
    const now = Date.now();
    const before = dayKey(now - 2 * DAY);
    await t.run((ctx) => ctx.db.insert("usagePeopleDaily", { at: now - 2 * DAY, day: before, person: P1, called: true }));
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (String(init.body).includes("FROM app_vitals ")) return new Response(JSON.stringify({ data: [{ session: P1, kind: "load", platform: "web", at: Math.floor(now / 1000), ms: 900 }] }));
      const points = String(init.body).includes("FROM usage_people ");
      return new Response(JSON.stringify({ data: points ? [{ person: P1, kind: "wrote", day: `${before} 00:00:00` }, { person: P2, kind: "called", day: `${dayKey(now)} 00:00:00` }] : [] }));
    });
    const response = await gatewayPost(t, "/gateway/usage/export", { since: now - 5 * DAY });
    vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
    // Refused is the run's failure, never a day with nobody in it.
    await expect(gatewayPost(t, "/gateway/usage/export", { since: now - 5 * DAY })).rejects.toThrow(/could not be read/);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    const body = await response.json();
    // The app's vitals come from there too (`lib/appVitalPoints.ts`).
    expect(body.vitals).toEqual([{ at: Math.floor(now / 1000) * 1000, platform: "web", kind: "load", ms: 900, session: P1 }]);
    expect(body.activity).toEqual([
      { day: before, person: P1, wrote: true, called: true },
      { day: dayKey(now), person: P2, wrote: false, called: true },
    ]);
  });

  test("the export is the gateway's alone", async () => {
    const t = setupTest();
    for (const secret of [null, `${TEST_GATEWAY_SECRET}x`]) {
      const response = await gatewayPost(t, "/gateway/usage/export", { since: 0 }, { secret });
      expect(response.status).toBe(401);
    }
    const ok = await gatewayPost(t, "/gateway/usage/export", { since: 0 });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(Object.keys(body).sort()).toEqual(["activity", "bugs", "calls", "connectors", "cut", "firstDay", "groupTexts", "onboarding", "replies", "signups", "staffPeople", "testPeople", "texts", "timingsError", "vitals"]);
    expect(body.calls).toEqual([]);
    expect(body.connectors).toEqual([]);
    expect(typeof body.timingsError).toBe("string");
  });
});

describe("the timings, from Analytics Engine", () => {
  test("the queries are built from a number and this deployment's datasets", () => {
    const q = timingQueries(timingDatasets({ APP_ENV: "staging" }), 1_764_000_000_123);
    expect(q.calls).toContain("FROM mcp_entry_staging");
    expect(q.calls).toContain("toDateTime(1764000000)");
    expect(q.replies).toContain("FROM tex_text_timing_staging");
    // Connector outcomes come from their own dataset, never the sampled timings (2026-11-30: weights 1 to 6 there).
    expect(q.connectors).toContain("FROM connector_calls_staging ");
    expect(q.connectors).not.toContain("mcp_entry");
    expect(q.connectors).toContain("_sample_interval AS weight");
    expect(q.connectors).toContain("blob3 AS step");
    expect(q.connectors).toContain("blob1 IN ('mcp', 'tex')");
    expect(q.connectors).toContain("startsWith(blob3, 'connector:')");
    expect(q.connectors).toContain("toDateTime(1764000000)");
  });

  test("rows not shaped as the gateway writes them are dropped", () => {
    expect(
      callsOf([
        { timestamp: "2026-11-25 05:00:00", call: "tools/call:orient", state: "ok", client: "Claude", ms: "546.4", weight: "3" },
        { timestamp: "2026-11-25 05:00:01", call: "tools/call:write:remember", state: "failed", client: "<b>x</b>", ms: 90, weight: 0 },
        { timestamp: "2026-11-25 05:00:02", call: "tools/call:DROP TABLE", state: "ok", client: "", ms: 1, weight: 1 },
        { timestamp: "nope", call: "tools/call:fetch", state: "ok", client: "", ms: 1, weight: 1 },
      ]),
    ).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), tool: "orient", ms: 546, ok: true, client: "Claude", weight: 3 },
      { at: Date.parse("2026-11-25T05:00:01Z"), tool: "write:remember", ms: 90, ok: false, client: "", weight: 1 },
    ]);
    expect(repliesOf([{ timestamp: "2026-11-25 05:00:00", kind: "one", first: 12271 }, { timestamp: "2026-11-25 05:00:00", kind: "x", first: 1 }])).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), kind: "one", seconds: 12.3 },
    ]);
  });

  test("connector points keep a surface, a tool, an action, a closed cause code and the client, and drop anything else", () => {
    const good = { timestamp: "2026-11-25 05:00:00", surface: "mcp", step: "connector:send:email", state: "ok", client: "Claude", cause: "", ms: "812.4", weight: "2" };
    const out = connectorsOf([
      good,
      { timestamp: "2026-11-25 05:00:01", surface: "tex", step: "connector:send:calendar", state: "ok", client: "Tex", cause: "held", ms: 300, weight: 3 },
      { timestamp: "2026-11-25 05:00:02", surface: "mcp", step: "connector:send:email", state: "failed", client: "Claude", cause: "refused", ms: 120, weight: 1 },
      { timestamp: "2026-11-25 05:00:03", surface: "mcp", step: "connector:send:email", state: "failed", client: "", cause: "Permission denied: alice@example.com", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:04", surface: "mcp", step: "connector:send:email", state: "failed", client: "<b>x</b>", cause: "5xx", ms: 5, weight: 0 },
      { timestamp: "2026-11-25 05:00:05", surface: "mcp", step: "connector:send:email:extra", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:06", surface: "mcp", step: "connector:../x", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:07", surface: "mcp", step: "to_response", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:08", surface: "door", step: "connector:send:email", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "nope", surface: "mcp", step: "connector:send:email", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
    ]);
    expect(out).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), tool: "send", action: "email", ok: true, cause: "", client: "Claude", surface: "mcp", ms: 812, weight: 2 },
      { at: Date.parse("2026-11-25T05:00:01Z"), tool: "send", action: "calendar", ok: true, cause: "held", client: "Tex", surface: "tex", ms: 300, weight: 3 },
      { at: Date.parse("2026-11-25T05:00:02Z"), tool: "send", action: "email", ok: false, cause: "refused", client: "Claude", surface: "mcp", ms: 120, weight: 1 },
      { at: Date.parse("2026-11-25T05:00:03Z"), tool: "send", action: "email", ok: false, cause: "other", client: "", surface: "mcp", ms: 5, weight: 1 },
      { at: Date.parse("2026-11-25T05:00:04Z"), tool: "send", action: "email", ok: false, cause: "5xx", client: "", surface: "mcp", ms: 5, weight: 1 },
    ]);
    // Nothing of a cause's words, a client's odd text or an address reaches the output.
    const dumped = JSON.stringify(out);
    expect(dumped.includes("alice@example.com")).toBe(false);
    expect(dumped.includes("Permission")).toBe(false);
    expect(dumped.includes("<b>")).toBe(false);
  });

  test("each deployment reads its own connector dataset", () => {
    expect(timingDatasets({})).toEqual({ calls: "mcp_entry", replies: "tex_text_timing", connectors: "connector_calls" });
    expect(timingDatasets({ APP_ENV: " Staging " }).connectors).toBe("connector_calls_staging");
  });

  test("the connectors query is the one sent for connector rows, and reads the new dataset", async () => {
    const sent: string[] = [];
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      sent.push(body);
      const data = body.includes("FROM connector_calls ")
        ? [{ timestamp: "2026-11-29 23:56:44", surface: "mcp", step: "connector:send:api", state: "ok", client: "Claude", cause: "", ms: 900, weight: 1 }]
        : [];
      return new Response(JSON.stringify({ data }));
    }) as unknown as typeof fetch;
    const out = await usageTimings(env, 0, fetchImpl);
    expect(sent.filter((q) => q.includes("FROM connector_calls "))).toHaveLength(1);
    expect(out.connectors).toEqual([{ at: Date.parse("2026-11-29T23:56:44Z"), tool: "send", action: "api", ok: true, cause: "", client: "Claude", surface: "mcp", ms: 900, weight: 1 }]);
  });

  test("a failed read says so and returns nothing", async () => {
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
    const down = await usageTimings(env, 0, (async () => new Response("no", { status: 403 })) as typeof fetch);
    expect(down).toEqual({ calls: [], replies: [], connectors: [], error: "Cloudflare answered 403" });
  });
});
